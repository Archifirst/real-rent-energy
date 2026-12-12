"""
실월세 Lab (RealRent Energy) 로컬 개발 서버 & API 프록시 (Python 3 표준 라이브러리 전용)
- 정적 웹 앱(HTML/CSS/ES Modules) 제공
- /api/parse-listing: 부동산 링크 공개 메타데이터(OG/title/description) 안전 조회 (SSRF 방어 포함)
- /api/building-ledger: 국토교통부 건축HUB 건축물대장(BldRgstHubService/getBrTitleInfo) 조회
- /api/gemini-analyze: Google Gemini API 서버 프록시 (.env의 GEMINI_API_KEY 보호, 자동 최신 모델 탐색)

실행 방법:
    python server.py
기본 주소: http://127.0.0.1:8765
"""

import html
import http.server
import ipaddress
import json
import os
import re
import socket
import socketserver
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_PORT = int(os.environ.get("PORT", "8765"))

DEFAULT_GEMINI_MODELS = [
    "gemini-flash-latest",
    "gemini-3-flash-preview",
    "gemini-2.5-flash-lite",
]
EXCLUDED_GEMINI_RE = re.compile(
    r"(embedding|imagen|veo|tts|audio|live|robotics|computer-use|deep-research|aqa|bisection|learnlm|gemma|image-generation)",
    re.IGNORECASE,
)
_CACHED_GEMINI_MODEL = ""


def normalize_gemini_model_id(name: str) -> str:
    return re.sub(r"^models/", "", str(name or "")).strip()


def score_gemini_model(model_id: str) -> float:
    lower = model_id.lower()
    if "gemini" not in lower or EXCLUDED_GEMINI_RE.search(lower):
        return -1.0
    m = re.search(r"gemini-(\d+(?:\.\d+)?)", lower)
    ver = float(m.group(1)) if m else 1.0
    score = ver * 100.0
    if lower == "gemini-flash-latest":
        score += 450.0
    if "flash" in lower and "lite" not in lower:
        score += 60.0
    elif "flash-lite" in lower:
        score += 40.0
    elif "pro" in lower:
        score += 20.0
    if "preview" in lower or "exp" in lower:
        score -= 8.0
    return score


def pick_best_gemini_models(raw_models: list) -> list[str]:
    scored = []
    for item in raw_models or []:
        methods = item.get("supportedGenerationMethods") or []
        if "generateContent" not in methods:
            continue
        mid = normalize_gemini_model_id(item.get("name", ""))
        sc = score_gemini_model(mid)
        if sc > 0:
            scored.append((sc, mid))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [mid for _, mid in scored]


def discover_active_gemini_models(api_key: str) -> list[str]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models?key={urllib.parse.quote(api_key)}"
    try:
        with urllib.request.urlopen(url, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        return pick_best_gemini_models(data.get("models") or [])
    except Exception:
        return []


def load_dotenv(env_path: Path) -> None:
    if not env_path.exists():
        return
    try:
        for line in env_path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, value = stripped.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


def is_safe_public_url(raw_url: str) -> tuple[bool, str]:
    """OWASP SSRF 방어: HTTP/HTTPS만 허용하고 사설/루프백/링크로컬 IP 차단"""
    try:
        parsed = urllib.parse.urlparse(raw_url)
    except ValueError:
        return False, "잘못된 URL 형식입니다."

    if parsed.scheme not in ("http", "https"):
        return False, "http 또는 https URL만 허용됩니다."
    host = parsed.hostname
    if not host:
        return False, "호스트명이 비어 있습니다."
    if host.lower() in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return False, "로컬 주소는 조회할 수 없습니다."

    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
        for info in infos:
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False, "내부망/사설 IP는 보안상 차단되었습니다."
    except socket.gaierror:
        return False, "도메인 DNS를 확인할 수 없습니다."
    return True, ""


def extract_meta_from_html(body: str) -> dict:
    title = ""
    description = ""

    og_title = re.search(
        r'<meta[^>]+(?:property|name)=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
        body,
        re.IGNORECASE,
    )
    if og_title:
        title = html.unescape(og_title.group(1)).strip()
    else:
        t_match = re.search(r"<title[^>]*>(.*?)</title>", body, re.IGNORECASE | re.DOTALL)
        if t_match:
            title = html.unescape(re.sub(r"\s+", " ", t_match.group(1))).strip()

    og_desc = re.search(
        r'<meta[^>]+(?:property|name)=["\'](?:og:description|description)["\'][^>]+content=["\']([^"\']+)["\']',
        body,
        re.IGNORECASE,
    )
    if og_desc:
        description = html.unescape(og_desc.group(1)).strip()

    # JSON-LD 내 텍스트 보조 추출
    json_ld_blocks = re.findall(
        r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        body,
        re.IGNORECASE | re.DOTALL,
    )
    snippet = ""
    if json_ld_blocks:
        snippet = re.sub(r"\s+", " ", json_ld_blocks[0])[:600]

    return {"title": title, "description": description, "snippet": snippet}


class RealRentHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        # ES Modules MIME 및 보안 헤더 보강
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        super().end_headers()

    def guess_type(self, path):
        if str(path).endswith(".js") or str(path).endswith(".mjs"):
            return "application/javascript; charset=utf-8"
        if str(path).endswith(".css"):
            return "text/css; charset=utf-8"
        if str(path).endswith(".json") or str(path).endswith(".webmanifest"):
            return "application/json; charset=utf-8"
        return super().guess_type(path)

    def _send_json(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 15 * 1024 * 1024:  # 최대 15MB (도면 업로드 고려)
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return {}

    def do_GET(self):
        if self.path == "/api/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "hasServerGeminiKey": bool(os.environ.get("GEMINI_API_KEY")),
                    "hasServerLedgerKey": bool(os.environ.get("DATA_GO_KR_SERVICE_KEY")),
                },
            )
            return
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/parse-listing":
            self._handle_parse_listing()
        elif self.path == "/api/building-ledger":
            self._handle_building_ledger()
        elif self.path == "/api/gemini-analyze":
            self._handle_gemini_analyze()
        else:
            self._send_json(404, {"ok": False, "message": "알 수 없는 API 엔드포인트입니다."})

    def _handle_parse_listing(self):
        body = self._read_json_body()
        url = str(body.get("url", "")).strip()
        safe, err = is_safe_public_url(url)
        if not safe:
            self._send_json(400, {"ok": False, "message": err})
            return

        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; RealRentEnergyBot/1.0; +https://github.com)",
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.5",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=7) as resp:
                raw_bytes = resp.read(250_000)
                charset = resp.headers.get_content_charset() or "utf-8"
                html_text = raw_bytes.decode(charset, errors="replace")
                meta = extract_meta_from_html(html_text)
                self._send_json(200, {"ok": True, **meta})
        except urllib.error.HTTPError as e:
            self._send_json(
                200,
                {
                    "ok": False,
                    "message": f"대상 사이트가 자동 접근을 제한했습니다 (HTTP {e.code}). 매물 텍스트를 복사해 붙여넣어 주세요.",
                },
            )
        except Exception as e:
            self._send_json(
                200,
                {
                    "ok": False,
                    "message": f"링크 메타데이터 조회 실패: {type(e).__name__}. 매물 설명을 직접 붙여넣어 주세요.",
                },
            )

    def _handle_building_ledger(self):
        body = self._read_json_body()
        service_key = str(body.get("serviceKey") or os.environ.get("DATA_GO_KR_SERVICE_KEY") or "").strip()
        address = str(body.get("address", "")).strip()
        sigungu_cd = re.sub(r"\D", "", str(body.get("sigunguCd", "")))
        bjdong_cd = re.sub(r"\D", "", str(body.get("bjdongCd", "")))
        bun = re.sub(r"\D", "", str(body.get("bun", "0"))).zfill(4)
        ji = re.sub(r"\D", "", str(body.get("ji", "0"))).zfill(4)

        if not service_key:
            self._send_json(
                200,
                {
                    "ok": False,
                    "message": "공공데이터포털 건축물대장 인증키(DATA_GO_KR_SERVICE_KEY)가 설정되지 않았습니다.",
                },
            )
            return

        # 인증키가 이미 URL 인코딩되어 있는지 여부에 따라 안전하게 구성
        encoded_key = service_key if "%" in service_key else urllib.parse.quote(service_key, safe="")

        # 법정동코드가 비어 있고 주소가 있으면 행안부 StanReginCd API로 자동 해석 시도
        if (len(sigungu_cd) != 5 or len(bjdong_cd) != 5) and address:
            region_match = re.search(
                r"([가-힣]+(?:시|도)?\s*[가-힣]+(?:구|군|시)\s+[가-힣0-9]+(?:동|읍|면|가|리))",
                address,
            )
            q_name = region_match.group(1).strip() if region_match else re.sub(r"\d+(?:-\d+)?", "", address).strip()
            if q_name:
                reg_url = (
                    f"https://apis.data.go.kr/1741000/StanReginCd/getStanReginCdList"
                    f"?serviceKey={encoded_key}&pageNo=1&numOfRows=5&type=json&flag=Y"
                    f"&locatadd_nm={urllib.parse.quote(q_name)}"
                )
                try:
                    with urllib.request.urlopen(reg_url, timeout=6) as r_resp:
                        r_data = json.loads(r_resp.read().decode("utf-8", errors="replace"))
                    rows = (r_data.get("StanReginCd") or [None, {}])[1].get("row") or []
                    if rows:
                        code10 = re.sub(r"\D", "", str(rows[0].get("region_cd", "")))
                        if len(code10) == 10:
                            sigungu_cd, bjdong_cd = code10[:5], code10[5:10]
                except Exception:
                    pass

        if len(sigungu_cd) != 5 or len(bjdong_cd) != 5:
            self._send_json(
                200,
                {"ok": False, "message": "시군구코드(5자리)와 법정동코드(5자리)를 찾지 못했습니다. [주소 검색]을 이용해 주세요."},
            )
            return

        query = (
            f"serviceKey={encoded_key}&sigunguCd={sigungu_cd}&bjdongCd={bjdong_cd}"
            f"&platGbCd=0&bun={bun}&ji={ji}&numOfRows=5&pageNo=1&_type=json"
        )
        endpoint = f"https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?{query}"

        try:
            with urllib.request.urlopen(endpoint, timeout=8) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
            items = data.get("response", {}).get("body", {}).get("items", {}).get("item")
            if isinstance(items, list) and items:
                record = items[0]
            elif isinstance(items, dict):
                record = items
            else:
                self._send_json(200, {"ok": False, "message": "해당 지번의 건축물대장 표제부를 찾지 못했습니다."})
                return

            use_apr = str(record.get("useAprDay", ""))
            year = int(use_apr[:4]) if len(use_apr) >= 4 and use_apr[:4].isdigit() else None
            self._send_json(
                200,
                {
                    "ok": True,
                    "record": {
                        "bldNm": record.get("bldNm") or "",
                        "platPlc": record.get("platPlc") or "",
                        "mainPurpsCdNm": record.get("mainPurpsCdNm") or "",
                        "strctCdNm": record.get("strctCdNm") or "",
                        "useAprDay": use_apr,
                        "permitYear": year,
                        "grndFlrCnt": record.get("grndFlrCnt"),
                        "ugrndFlrCnt": record.get("ugrndFlrCnt"),
                        "totArea": record.get("totArea"),
                    },
                },
            )
        except Exception as e:
            self._send_json(200, {"ok": False, "message": f"건축물대장 API 조회 오류: {e}"})

    def _handle_gemini_analyze(self):
        body = self._read_json_body()
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            self._send_json(
                400,
                {
                    "ok": False,
                    "message": "서버에 GEMINI_API_KEY가 설정되지 않았습니다. 상단 [API 설정]에서 키를 입력하거나 .env 파일에 추가하세요.",
                },
            )
            return

        prompt = str(body.get("prompt", "")).strip()
        inline_data = body.get("inlineData")
        use_google_search = bool(body.get("useGoogleSearch", False))
        if not prompt:
            self._send_json(400, {"ok": False, "message": "프롬프트가 비어 있습니다."})
            return

        parts = [{"text": prompt}]
        if isinstance(inline_data, dict) and inline_data.get("data") and inline_data.get("mimeType"):
            parts.append(
                {
                    "inline_data": {
                        "mime_type": inline_data["mimeType"],
                        "data": inline_data["data"],
                    }
                }
            )

        payload_obj = {"contents": [{"parts": parts}]}
        if use_google_search:
            payload_obj["tools"] = [{"google_search": {}}]
        req_payload = json.dumps(payload_obj).encode("utf-8")

        global _CACHED_GEMINI_MODEL
        env_model = normalize_gemini_model_id(os.environ.get("GEMINI_MODEL", ""))
        initial_queue = [m for m in [env_model, _CACHED_GEMINI_MODEL, *DEFAULT_GEMINI_MODELS] if m]
        tried = set()
        last_status = 502
        last_err = "알 수 없는 오류"

        def try_models(models: list[str]):
            nonlocal last_status, last_err
            global _CACHED_GEMINI_MODEL
            for mid in models:
                if not mid or mid in tried:
                    continue
                tried.add(mid)
                endpoint = (
                    "https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{urllib.parse.quote(mid)}:generateContent?key={urllib.parse.quote(api_key)}"
                )
                req = urllib.request.Request(
                    endpoint,
                    data=req_payload,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=45) as resp:
                        data = json.loads(resp.read().decode("utf-8", errors="replace"))
                    candidates = data.get("candidates") or []
                    text = ""
                    if candidates:
                        text = "\n".join(
                            p.get("text", "") for p in candidates[0].get("content", {}).get("parts", [])
                        ).strip()
                    _CACHED_GEMINI_MODEL = mid
                    return {"text": text, "model": mid}
                except urllib.error.HTTPError as e:
                    last_status = e.code
                    last_err = e.read().decode("utf-8", errors="replace")[:220]
                    if e.code not in (404, 429, 503):
                        break
                except Exception as e:
                    last_status = 502
                    last_err = str(e)
                    break
            return None

        result = try_models(initial_queue)
        if result is None and last_status in (404, 429, 503):
            _CACHED_GEMINI_MODEL = ""
            discovered = [m for m in discover_active_gemini_models(api_key) if m not in tried]
            if discovered:
                result = try_models(discovered[:4])

        if result is not None:
            self._send_json(200, {"ok": True, "text": result["text"], "model": result["model"]})
        else:
            self._send_json(502, {"ok": False, "message": f"Gemini API 오류 ({last_status}): {last_err}"})


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def main():
    load_dotenv(BASE_DIR / ".env")
    load_dotenv(BASE_DIR / ".env.local")
    port = DEFAULT_PORT
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        port = int(sys.argv[1])
    server = ThreadingHTTPServer(("127.0.0.1", port), RealRentHandler)
    print(f"RealRent Energy server running at http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    main()
