/**
 * 한국 행정구역 -> 기후권역(중부1/중부2/남부/제주) 매핑 및 주요 시군구 법정동 코드(건축물대장 조회 보조)
 */

export const REGION_CLIMATE_RULES = [
  { keywords: ['제주', '서귀포'], zone: 'jeju' },
  {
    keywords: [
      '춘천', '원주', '홍천', '횡성', '영월', '평창', '정선', '철원', '화천', '양구', '인제', '태백', '강원',
      '연천', '포천', '가평', '파주', '동두천', '양주', '제천', '단양', '봉화', '청송', '영양',
    ],
    zone: 'central1',
  },
  {
    keywords: [
      '부산', '대구', '광주', '울산', '경남', '경상남도', '전남', '전라남도', '전북', '전북특별자치도',
      '창원', '김해', '진주', '거제', '통영', '포항', '경주', '구미', '여수', '순천', '목포', '전주', '익산', '군산',
    ],
    zone: 'southern',
  },
  {
    keywords: [
      '서울', '인천', '경기', '수원', '성남', '분당', '판교', '용인', '고양', '안양', '부천', '화성', '평택',
      '대전', '세종', '충남', '충북', '청주', '천안', '아산', '강릉', '속초', '동해', '삼척',
    ],
    zone: 'central2',
  },
];

export const COMMON_SIGUNGU_CODES = {
  '종로구': '11110', '중구': '11140', '용산구': '11170', '성동구': '11200',
  '광진구': '11215', '동대문구': '11230', '중랑구': '11260', '성북구': '11290',
  '강북구': '11305', '도봉구': '11320', '노원구': '11350', '은평구': '11380',
  '서대문구': '11410', '마포구': '11440', '양천구': '11470', '강서구': '11500',
  '구로구': '11530', '금천구': '11545', '영등포구': '11560', '동작구': '11590',
  '관악구': '11620', '서초구': '11650', '강남구': '11680', '송파구': '11710',
  '강동구': '11740', '분당구': '41135', '수지구': '41465', '해운대구': '26350',
  '수성구': '27260', '유성구': '30200',
};

export function inferClimateZoneFromAddress(address = '') {
  const normalized = String(address || '').trim();
  if (!normalized) return null;
  for (const rule of REGION_CLIMATE_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule.zone;
    }
  }
  return null;
}

export function extractSigunguCodeFromAddress(address = '') {
  const normalized = String(address || '');
  for (const [gu, code] of Object.entries(COMMON_SIGUNGU_CODES)) {
    if (normalized.includes(gu)) {
      return { gu, sigunguCd: code };
    }
  }
  return null;
}
