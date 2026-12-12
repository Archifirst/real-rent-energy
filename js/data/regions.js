/**
 * 한국 행정구역 -> 기상청(KMA) 대표 관측지점 및 법정 기후권역(중부1/중부2/남부/제주) 매핑
 * 및 주요 시군구 법정동 코드(건축물대장 조회 보조)
 */

export const STATION_ADDRESS_RULES = [
  { station: 'seogwipo', zone: 'jeju', keywords: ['서귀포'] },
  { station: 'jeju', zone: 'jeju', keywords: ['제주'] },
  { station: 'busan', zone: 'southern', keywords: ['부산', '해운대'] },
  { station: 'ulsan', zone: 'southern', keywords: ['울산'] },
  { station: 'incheon', zone: 'central2', keywords: ['인천', '부천', '김포', '시흥'] },
  { station: 'seoul', zone: 'central2', keywords: ['서울', '고양', '일산', '의정부', '구리', '남양주'] },
  {
    station: 'chuncheon',
    zone: 'central1',
    keywords: [
      '춘천', '원주', '홍천', '횡성', '영월', '평창', '정선', '철원', '화천', '양구', '인제', '태백',
      '연천', '포천', '가평', '파주', '동두천', '양주', '제천', '단양', '봉화', '청송', '영양',
    ],
  },
  {
    station: 'suwon',
    zone: 'central2',
    keywords: ['수원', '성남', '분당', '판교', '용인', '화성', '평택', '안양', '안산', '오산', '군포', '의왕', '광명', '과천', '하남', '이천', '안성', '여주', '경기'],
  },
  { station: 'cheongju', zone: 'central2', keywords: ['청주', '충주', '음성', '진천', '괴산', '보은', '옥천', '영동', '증평', '충북', '충청북도'] },
  { station: 'daejeon', zone: 'central2', keywords: ['대전', '세종', '천안', '아산', '공주', '논산', '계룡', '서산', '당진', '보령', '홍성', '충남', '충청남도'] },
  { station: 'jeonju', zone: 'southern', keywords: ['전주', '익산', '군산', '정읍', '남원', '김제', '완주', '전북'] },
  { station: 'gwangju', zone: 'southern', keywords: ['광주', '목포', '여수', '순천', '나주', '광양', '담양', '화순', '무안', '전남', '전라남도'] },
  { station: 'pohang', zone: 'southern', keywords: ['포항', '경주', '영덕', '울진'] },
  { station: 'changwon', zone: 'southern', keywords: ['창원', '김해', '진주', '거제', '통영', '양산', '사천', '밀양', '경남', '경상남도'] },
  { station: 'daegu', zone: 'southern', keywords: ['대구', '구미', '경산', '김천', '안동', '영주', '상주', '영천', '칠곡', '경북', '경상북도'] },
  { station: 'gangneung', zone: 'central2', keywords: ['강릉', '속초', '동해', '삼척', '고성', '양양', '강원'] },
];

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

export function inferWeatherStationFromAddress(address = '') {
  const normalized = String(address || '').trim();
  if (!normalized) return null;
  for (const rule of STATION_ADDRESS_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return { station: rule.station, zone: rule.zone };
    }
  }
  return null;
}

export function inferClimateZoneFromAddress(address = '') {
  const matched = inferWeatherStationFromAddress(address);
  if (matched) return matched.zone;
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
