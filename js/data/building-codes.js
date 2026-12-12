/**
 * 국토교통부 「건축물의 에너지절약설계기준」 연도별·기후지역별·부위별 열관류율(U-value, W/m²·K)
 * 및 한국 4대 기후권역 월별 표준 기상 데이터 (기상청 30년 평년값 및 한국태양에너지학회 수직면 일사량 기반)
 *
 * 참고 기준:
 * - 국토교통부 고시 「건축물의 에너지절약설계기준」 별표1 (1979 ~ 현행 2018.09 개정 이후)
 * - ISO 13789 (건물 외피 열전달계수 및 비난방공간 온도저감계수 b_tr)
 * - 기상청(KMA) 1991-2020 기후평년값 (서울/춘천/부산/제주 대표 지점)
 */

export const CLIMATE_ZONES = {
  central1: {
    id: 'central1',
    name: '중부1지역',
    description: '강원(영동 제외), 경기 북부(연천·포천·가평 등), 충북 제천 등 한랭지',
    representativeCity: '춘천/파주',
    // 1~12월 월평균 외기온도 (°C)
    monthlyTempC: [-4.1, -1.2, 4.9, 11.6, 17.3, 21.8, 24.7, 25.0, 19.7, 12.6, 5.2, -1.8],
    // 1~12월 남향 수직면 월간 누적 일사량 (kWh/m²·month)
    monthlySolarSouthKwhM2: [96, 98, 108, 104, 96, 84, 72, 82, 95, 108, 92, 90],
    groundTempC: [3.5, 3.0, 5.0, 9.0, 13.5, 17.5, 20.5, 21.5, 18.5, 14.0, 9.0, 5.5],
    gasRatePerMJ: 22.85,
  },
  central2: {
    id: 'central2',
    name: '중부2지역',
    description: '서울, 인천, 경기(북부 제외), 대전, 세종, 충청권, 경북 북부 등',
    representativeCity: '서울/수도권',
    monthlyTempC: [-1.9, 0.7, 6.1, 12.6, 18.2, 22.7, 25.3, 26.1, 21.4, 14.8, 7.2, 0.2],
    monthlySolarSouthKwhM2: [92, 96, 109, 106, 98, 86, 70, 84, 96, 107, 90, 88],
    groundTempC: [5.0, 4.5, 6.5, 10.5, 15.0, 19.0, 21.5, 22.5, 19.5, 15.0, 10.5, 6.5],
    gasRatePerMJ: 22.5268,
  },
  southern: {
    id: 'southern',
    name: '남부지역',
    description: '부산, 대구, 광주, 울산, 경남·전남·전북·경북 남부 등',
    representativeCity: '부산/대구/광주',
    monthlyTempC: [2.2, 4.4, 8.9, 14.2, 18.9, 22.4, 25.7, 26.7, 22.7, 17.4, 11.1, 4.5],
    monthlySolarSouthKwhM2: [104, 104, 112, 106, 96, 84, 82, 94, 98, 112, 100, 100],
    groundTempC: [7.5, 7.2, 9.0, 12.5, 16.5, 20.0, 22.8, 23.8, 21.2, 17.0, 12.5, 9.0],
    gasRatePerMJ: 23.1,
  },
  jeju: {
    id: 'jeju',
    name: '제주지역',
    description: '제주특별자치도 전역',
    representativeCity: '제주/서귀포',
    monthlyTempC: [6.1, 6.8, 9.8, 14.2, 18.2, 21.7, 26.1, 27.1, 23.4, 18.6, 13.4, 8.4],
    monthlySolarSouthKwhM2: [78, 86, 106, 108, 102, 88, 94, 104, 98, 102, 86, 74],
    groundTempC: [10.0, 9.8, 11.2, 14.0, 17.5, 20.5, 23.5, 24.5, 22.2, 18.5, 14.8, 11.5],
    gasRatePerMJ: 24.2,
  },
};

/**
 * 기상청(KMA) 1991~2020 기후평년값 16개 주요 ASOS 관측지점
 * - 각 지점의 월평균 외기온도(°C), 남향 수직면 일사량(kWh/m²·month), 급수/지중온도(°C) 및 법정 기후권역 매핑
 */
export const KMA_WEATHER_STATIONS = {
  chuncheon: {
    id: 'chuncheon',
    stationCode: '101',
    name: '춘천 (강원 내륙·경기북부)',
    shortName: '춘천',
    climateZone: 'central1',
    monthlyTempC: [-4.1, -1.2, 4.9, 11.7, 17.5, 22.1, 24.9, 25.3, 20.1, 13.0, 5.5, -1.7],
    monthlySolarSouthKwhM2: [96, 98, 108, 104, 96, 84, 72, 82, 95, 108, 92, 90],
    groundTempC: [3.5, 3.0, 5.0, 9.0, 13.5, 17.5, 20.5, 21.5, 18.5, 14.0, 9.0, 5.5],
  },
  seoul: {
    id: 'seoul',
    stationCode: '108',
    name: '서울',
    shortName: '서울',
    climateZone: 'central2',
    monthlyTempC: [-1.9, 0.7, 6.1, 12.6, 18.2, 22.7, 25.3, 26.1, 21.6, 15.0, 7.5, 0.2],
    monthlySolarSouthKwhM2: [92, 96, 109, 106, 98, 86, 70, 84, 96, 107, 90, 88],
    groundTempC: [5.0, 4.5, 6.5, 10.5, 15.0, 19.0, 21.5, 22.5, 19.5, 15.0, 10.5, 6.5],
  },
  incheon: {
    id: 'incheon',
    stationCode: '112',
    name: '인천 (서해안 수도권)',
    shortName: '인천',
    climateZone: 'central2',
    monthlyTempC: [-1.5, 0.7, 5.6, 11.5, 16.8, 21.3, 24.4, 25.6, 21.5, 15.3, 7.9, 0.7],
    monthlySolarSouthKwhM2: [90, 95, 108, 106, 99, 86, 72, 85, 96, 106, 88, 86],
    groundTempC: [5.2, 4.7, 6.4, 10.0, 14.4, 18.4, 21.2, 22.2, 19.4, 15.1, 10.6, 6.7],
  },
  suwon: {
    id: 'suwon',
    stationCode: '119',
    name: '수원 · 경기남부 (성남·용인·화성)',
    shortName: '수원',
    climateZone: 'central2',
    monthlyTempC: [-2.1, 0.4, 5.8, 12.2, 17.8, 22.4, 25.2, 26.0, 21.3, 14.4, 7.1, -0.1],
    monthlySolarSouthKwhM2: [93, 97, 109, 106, 98, 86, 71, 84, 96, 107, 90, 89],
    groundTempC: [4.8, 4.4, 6.3, 10.2, 14.8, 18.8, 21.4, 22.4, 19.3, 14.8, 10.2, 6.3],
  },
  gangneung: {
    id: 'gangneung',
    stationCode: '105',
    name: '강릉 (강원 영동)',
    shortName: '강릉',
    climateZone: 'central2',
    monthlyTempC: [0.9, 2.7, 7.4, 13.4, 18.3, 21.5, 24.6, 25.0, 20.5, 14.8, 8.6, 2.6],
    monthlySolarSouthKwhM2: [98, 99, 109, 105, 98, 85, 76, 84, 94, 106, 94, 94],
    groundTempC: [6.2, 5.8, 7.5, 11.2, 15.2, 18.6, 21.4, 22.2, 19.4, 15.4, 11.2, 7.6],
  },
  cheongju: {
    id: 'cheongju',
    stationCode: '131',
    name: '청주 (충북)',
    shortName: '청주',
    climateZone: 'central2',
    monthlyTempC: [-1.5, 1.0, 6.5, 12.9, 18.4, 22.8, 25.6, 26.2, 21.2, 14.6, 7.4, 0.4],
    monthlySolarSouthKwhM2: [95, 98, 110, 106, 98, 86, 74, 86, 97, 108, 92, 91],
    groundTempC: [5.2, 4.8, 6.8, 10.8, 15.2, 19.2, 21.8, 22.7, 19.6, 15.0, 10.5, 6.6],
  },
  daejeon: {
    id: 'daejeon',
    stationCode: '133',
    name: '대전 · 세종 · 충남',
    shortName: '대전',
    climateZone: 'central2',
    monthlyTempC: [-0.9, 1.5, 6.9, 13.1, 18.5, 22.8, 25.6, 26.2, 21.3, 14.8, 7.8, 0.9],
    monthlySolarSouthKwhM2: [96, 99, 110, 106, 98, 86, 75, 87, 97, 108, 93, 92],
    groundTempC: [5.5, 5.1, 7.1, 11.0, 15.4, 19.3, 21.9, 22.8, 19.8, 15.3, 10.8, 6.9],
  },
  jeonju: {
    id: 'jeonju',
    stationCode: '146',
    name: '전주 (전북)',
    shortName: '전주',
    climateZone: 'southern',
    monthlyTempC: [-0.5, 1.6, 6.9, 13.0, 18.4, 22.7, 25.8, 26.5, 21.7, 15.2, 8.3, 1.5],
    monthlySolarSouthKwhM2: [96, 100, 110, 106, 97, 85, 76, 89, 97, 109, 95, 93],
    groundTempC: [5.8, 5.4, 7.3, 11.2, 15.5, 19.4, 22.1, 23.0, 20.1, 15.6, 11.2, 7.3],
  },
  gwangju: {
    id: 'gwangju',
    stationCode: '156',
    name: '광주 · 전남',
    shortName: '광주',
    climateZone: 'southern',
    monthlyTempC: [1.0, 2.8, 7.7, 13.6, 18.7, 22.6, 25.8, 26.5, 22.1, 16.0, 9.4, 2.9],
    monthlySolarSouthKwhM2: [98, 102, 111, 106, 97, 84, 78, 91, 98, 110, 97, 95],
    groundTempC: [6.8, 6.4, 8.2, 11.8, 16.0, 19.6, 22.4, 23.4, 20.6, 16.3, 11.9, 8.2],
  },
  daegu: {
    id: 'daegu',
    stationCode: '143',
    name: '대구 · 경북 내륙',
    shortName: '대구',
    climateZone: 'southern',
    monthlyTempC: [1.1, 3.3, 8.4, 14.5, 19.6, 23.2, 26.1, 26.7, 21.9, 16.0, 9.4, 2.9],
    monthlySolarSouthKwhM2: [105, 105, 113, 107, 98, 86, 80, 92, 97, 111, 100, 101],
    groundTempC: [6.8, 6.5, 8.4, 12.2, 16.4, 20.0, 22.6, 23.6, 20.7, 16.3, 11.8, 8.2],
  },
  pohang: {
    id: 'pohang',
    stationCode: '138',
    name: '포항 · 경주 (경북 동해안)',
    shortName: '포항',
    climateZone: 'southern',
    monthlyTempC: [2.1, 4.0, 8.3, 13.8, 18.5, 21.7, 25.0, 25.8, 21.5, 16.2, 10.2, 4.0],
    monthlySolarSouthKwhM2: [104, 104, 112, 106, 97, 85, 81, 92, 97, 110, 99, 100],
    groundTempC: [7.4, 7.1, 8.8, 12.3, 16.2, 19.6, 22.3, 23.2, 20.6, 16.5, 12.2, 8.8],
  },
  ulsan: {
    id: 'ulsan',
    stationCode: '152',
    name: '울산',
    shortName: '울산',
    climateZone: 'southern',
    monthlyTempC: [2.3, 4.3, 8.5, 13.7, 18.3, 21.6, 25.1, 26.0, 21.7, 16.3, 10.2, 4.1],
    monthlySolarSouthKwhM2: [104, 104, 112, 106, 96, 84, 82, 93, 98, 111, 100, 100],
    groundTempC: [7.5, 7.2, 8.9, 12.3, 16.2, 19.6, 22.4, 23.4, 20.8, 16.6, 12.3, 8.9],
  },
  changwon: {
    id: 'changwon',
    stationCode: '155',
    name: '창원 · 김해 · 경남',
    shortName: '창원',
    climateZone: 'southern',
    monthlyTempC: [2.8, 4.9, 9.1, 14.3, 18.9, 22.2, 25.5, 26.5, 22.4, 17.0, 10.7, 4.6],
    monthlySolarSouthKwhM2: [105, 105, 113, 107, 97, 84, 82, 94, 98, 112, 101, 101],
    groundTempC: [7.9, 7.6, 9.3, 12.7, 16.6, 20.0, 22.8, 23.8, 21.2, 17.0, 12.6, 9.2],
  },
  busan: {
    id: 'busan',
    stationCode: '159',
    name: '부산',
    shortName: '부산',
    climateZone: 'southern',
    monthlyTempC: [3.6, 5.4, 9.1, 13.8, 17.9, 21.0, 24.4, 26.1, 22.6, 17.9, 11.9, 5.8],
    monthlySolarSouthKwhM2: [106, 105, 112, 106, 96, 84, 83, 95, 99, 112, 102, 102],
    groundTempC: [8.4, 8.1, 9.6, 12.8, 16.5, 19.8, 22.6, 23.8, 21.4, 17.5, 13.3, 9.8],
  },
  jeju: {
    id: 'jeju',
    stationCode: '184',
    name: '제주 (제주시)',
    shortName: '제주',
    climateZone: 'jeju',
    monthlyTempC: [6.1, 6.8, 9.8, 14.2, 18.3, 21.7, 26.2, 27.2, 23.3, 18.6, 13.3, 8.3],
    monthlySolarSouthKwhM2: [78, 86, 106, 108, 102, 88, 94, 104, 98, 102, 86, 74],
    groundTempC: [10.0, 9.8, 11.2, 14.0, 17.5, 20.5, 23.5, 24.5, 22.2, 18.5, 14.8, 11.5],
  },
  seogwipo: {
    id: 'seogwipo',
    stationCode: '189',
    name: '서귀포 (제주 남부)',
    shortName: '서귀포',
    climateZone: 'jeju',
    monthlyTempC: [7.2, 8.1, 11.0, 15.0, 18.7, 21.7, 25.6, 27.2, 23.9, 19.4, 14.3, 9.2],
    monthlySolarSouthKwhM2: [86, 92, 108, 109, 102, 86, 92, 104, 99, 105, 92, 82],
    groundTempC: [10.8, 10.6, 12.0, 14.6, 18.0, 20.8, 23.6, 24.8, 22.6, 19.1, 15.5, 12.2],
  },
};

export const DEFAULT_STATION_BY_ZONE = {
  central1: 'chuncheon',
  central2: 'seoul',
  southern: 'busan',
  jeju: 'jeju',
};

/**
 * 선택된 기상청 관측지점(또는 기후권역 기본 지점)의 기상 프로필 반환
 */
export function resolveWeatherProfile(weatherStationId = '', climateZoneId = 'central2') {
  const station =
    KMA_WEATHER_STATIONS[weatherStationId] ||
    KMA_WEATHER_STATIONS[DEFAULT_STATION_BY_ZONE[climateZoneId] || 'seoul'] ||
    KMA_WEATHER_STATIONS.seoul;
  const zone = CLIMATE_ZONES[climateZoneId] || CLIMATE_ZONES[station.climateZone] || CLIMATE_ZONES.central2;
  const annualMeanC = Number(
    (station.monthlyTempC.reduce((acc, v) => acc + v, 0) / station.monthlyTempC.length).toFixed(1)
  );
  return {
    stationId: station.id,
    stationCode: station.stationCode,
    stationName: station.name,
    shortName: station.shortName,
    climateZone: zone.id,
    climateZoneName: zone.name,
    monthlyTempC: station.monthlyTempC,
    monthlySolarSouthKwhM2: station.monthlySolarSouthKwhM2,
    groundTempC: station.groundTempC,
    gasRatePerMJ: zone.gasRatePerMJ,
    annualMeanC,
    janTempC: station.monthlyTempC[0],
    augTempC: station.monthlyTempC[7],
  };
}

export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const MONTH_LABELS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

/**
 * 방위별 수직면 일사량 계수 (남향 = 1.00 기준, 북위 36~37.5° 한국 중위도 연평균/계절별 보정)
 */
export const ORIENTATION_SOLAR_FACTORS = {
  S:  { label: '남향',   winter: 1.00, summer: 1.00, shoulder: 1.00 },
  SE: { label: '남동향', winter: 0.85, summer: 1.15, shoulder: 0.96 },
  SW: { label: '남서향', winter: 0.85, summer: 1.22, shoulder: 0.98 },
  E:  { label: '동향',   winter: 0.52, summer: 1.25, shoulder: 0.82 },
  W:  { label: '서향',   winter: 0.52, summer: 1.38, shoulder: 0.86 },
  NE: { label: '북동향', winter: 0.28, summer: 0.88, shoulder: 0.52 },
  NW: { label: '북서향', winter: 0.28, summer: 0.96, shoulder: 0.56 },
  N:  { label: '북향',   winter: 0.22, summer: 0.62, shoulder: 0.36 },
};

/**
 * 건축 허가/준공 연도 구간별 법정 열관류율(U-value, W/m²·K)
 * - 공동주택(주택) 외기 직접 기준. 비공동주택(상가/오피스텔 외벽)은 약 1.15~1.35x 보정 적용.
 * - 출처: 국토교통부 「건축물의 에너지절약설계기준」 개정 이력 (1979, 1987, 2001, 2008, 2010, 2013, 2016, 2018~현행)
 */
export const U_VALUE_ERAS = [
  {
    id: 'pre1980',
    minYear: 1900,
    maxYear: 1979,
    label: '1979년 이전 (단열기준 도입 전)',
    ach50: 11.0,
    shgc: 0.72,
    uValues: {
      central1: { wall: 1.15, roof: 0.85, floor: 1.05, window: 4.50 },
      central2: { wall: 1.20, roof: 0.90, floor: 1.10, window: 4.70 },
      southern: { wall: 1.35, roof: 1.00, floor: 1.20, window: 5.00 },
      jeju:     { wall: 1.50, roof: 1.10, floor: 1.30, window: 5.20 },
    },
  },
  {
    id: '1980_1986',
    minYear: 1980,
    maxYear: 1986,
    label: '1980~1986년 (초기 단열기준)',
    ach50: 9.0,
    shgc: 0.68,
    uValues: {
      central1: { wall: 0.65, roof: 0.45, floor: 0.65, window: 3.60 },
      central2: { wall: 0.70, roof: 0.48, floor: 0.70, window: 3.80 },
      southern: { wall: 0.85, roof: 0.58, floor: 0.85, window: 4.10 },
      jeju:     { wall: 1.00, roof: 0.68, floor: 0.95, window: 4.40 },
    },
  },
  {
    id: '1987_2000',
    minYear: 1987,
    maxYear: 2000,
    label: '1987~2000년 (1차 강화 기준)',
    ach50: 7.2,
    shgc: 0.64,
    uValues: {
      central1: { wall: 0.52, roof: 0.38, floor: 0.52, window: 3.20 },
      central2: { wall: 0.58, roof: 0.41, floor: 0.58, window: 3.37 },
      southern: { wall: 0.70, roof: 0.48, floor: 0.70, window: 3.60 },
      jeju:     { wall: 0.90, roof: 0.58, floor: 0.85, window: 4.00 },
    },
  },
  {
    id: '2001_2007',
    minYear: 2001,
    maxYear: 2007,
    label: '2001~2007년 (에너지절약설계기준 본격화)',
    ach50: 5.6,
    shgc: 0.60,
    uValues: {
      central1: { wall: 0.42, roof: 0.27, floor: 0.38, window: 2.80 },
      central2: { wall: 0.47, roof: 0.29, floor: 0.41, window: 3.00 },
      southern: { wall: 0.58, roof: 0.35, floor: 0.47, window: 3.30 },
      jeju:     { wall: 0.76, roof: 0.41, floor: 0.58, window: 3.80 },
    },
  },
  {
    id: '2008_2010',
    minYear: 2008,
    maxYear: 2010,
    label: '2008~2010년 (복층유리 보편화)',
    ach50: 4.5,
    shgc: 0.56,
    uValues: {
      central1: { wall: 0.34, roof: 0.20, floor: 0.29, window: 2.30 },
      central2: { wall: 0.36, roof: 0.20, floor: 0.30, window: 2.40 },
      southern: { wall: 0.45, roof: 0.24, floor: 0.35, window: 2.70 },
      jeju:     { wall: 0.58, roof: 0.29, floor: 0.45, window: 3.30 },
    },
  },
  {
    id: '2011_2015',
    minYear: 2011,
    maxYear: 2015,
    label: '2011~2015년 (창호 에너지소비효율등급제 도입)',
    ach50: 3.5,
    shgc: 0.50,
    uValues: {
      central1: { wall: 0.24, roof: 0.17, floor: 0.22, window: 1.70 },
      central2: { wall: 0.27, roof: 0.18, floor: 0.24, window: 1.90 },
      southern: { wall: 0.34, roof: 0.22, floor: 0.29, window: 2.20 },
      jeju:     { wall: 0.44, roof: 0.28, floor: 0.36, window: 2.80 },
    },
  },
  {
    id: '2016_2017',
    minYear: 2016,
    maxYear: 2017,
    label: '2016~2017년 (패시브 수준 대폭 강화)',
    ach50: 2.6,
    shgc: 0.44,
    uValues: {
      central1: { wall: 0.18, roof: 0.15, floor: 0.18, window: 1.20 },
      central2: { wall: 0.21, roof: 0.15, floor: 0.18, window: 1.30 },
      southern: { wall: 0.26, roof: 0.18, floor: 0.22, window: 1.50 },
      jeju:     { wall: 0.36, roof: 0.25, floor: 0.29, window: 2.00 },
    },
  },
  {
    id: '2018_present',
    minYear: 2018,
    maxYear: 2100,
    label: '2018년 9월~현재 (현행 별표1 고단열 기준)',
    ach50: 1.9,
    shgc: 0.40,
    uValues: {
      central1: { wall: 0.15, roof: 0.15, floor: 0.15, window: 0.90 },
      central2: { wall: 0.17, roof: 0.18, floor: 0.17, window: 1.00 },
      southern: { wall: 0.22, roof: 0.25, floor: 0.22, window: 1.20 },
      jeju:     { wall: 0.29, roof: 0.25, floor: 0.29, window: 1.60 },
    },
  },
];

/**
 * 창호 유리 사양별 열관류율 및 일사취득계수(SHGC) 오버라이드 옵션
 */
export const GLAZING_TYPES = {
  auto: { id: 'auto', label: '허가년도 법규 기준 자동 추정', uValue: null, shgc: null },
  single: { id: 'single', label: '단판유리 (구축 알루미늄/목재창)', uValue: 5.2, shgc: 0.78 },
  double_old: { id: 'double_old', label: '일반 복층유리 (구형 이중창/PVC)', uValue: 2.8, shgc: 0.62 },
  double_pvc: { id: 'double_pvc', label: '일반 복층 이중창 (기밀 양호)', uValue: 1.8, shgc: 0.52 },
  lowe_double: { id: 'lowe_double', label: '로이(Low-E) 복층 + 아르곤', uValue: 1.25, shgc: 0.44 },
  lowe_triple: { id: 'lowe_triple', label: '로이(Low-E) 삼중 시스템창호', uValue: 0.85, shgc: 0.38 },
};

/**
 * 허가년도(준공년도에서 약 1~2년 전 인허가 시점 보정 선택 가능)와 지역, 용도에 따른 기준 U-value 조회
 */
export function lookupCodeUValues(permitYear, climateZoneId = 'central2', isCommercial = false) {
  const year = Number.isFinite(Number(permitYear)) ? Number(permitYear) : 2012;
  const zone = CLIMATE_ZONES[climateZoneId] ? climateZoneId : 'central2';
  const era = U_VALUE_ERAS.find((e) => year >= e.minYear && year <= e.maxYear) || U_VALUE_ERAS[U_VALUE_ERAS.length - 1];
  const base = era.uValues[zone];

  // 비공동주택(근린생활시설·업무시설)은 별표1 기준상 외벽/창호 기준이 공동주택보다 다소 완화됨
  const wallFactor = isCommercial ? 1.32 : 1.0;
  const winFactor = isCommercial ? 1.28 : 1.0;

  return {
    eraId: era.id,
    eraLabel: era.label,
    ach50: isCommercial ? era.ach50 * 1.15 : era.ach50,
    shgc: era.shgc,
    wall: Number((base.wall * wallFactor).toFixed(3)),
    roof: Number(base.roof.toFixed(3)),
    floor: Number(base.floor.toFixed(3)),
    window: Number((base.window * winFactor).toFixed(3)),
  };
}
