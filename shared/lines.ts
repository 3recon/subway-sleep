/** 서울시 실시간 지하철 API의 노선 ID → 이름, 표시용 짧은 이름, 노선 색 */
/** mark: 원 안에 넣을 글자(줄마다 한 항목). 없으면 short 한 줄 */
export interface LineInfo { name: string; short: string; color: string; dark?: boolean; mark?: string[] }

export const LINES: Record<string, LineInfo> = {
  '1001': { name: '1호선', short: '1', color: '#0052A4' },
  '1002': { name: '2호선', short: '2', color: '#00A84D' },
  '1003': { name: '3호선', short: '3', color: '#EF7C1C' },
  '1004': { name: '4호선', short: '4', color: '#00A5DE' },
  '1005': { name: '5호선', short: '5', color: '#996CAC' },
  '1006': { name: '6호선', short: '6', color: '#CD7C2F' },
  '1007': { name: '7호선', short: '7', color: '#747F00' },
  '1008': { name: '8호선', short: '8', color: '#E6186C' },
  '1009': { name: '9호선', short: '9', color: '#BDB092', dark: true },
  '1061': { name: '중앙선', short: '중앙', color: '#77C4A3', dark: true },
  '1063': { name: '경의중앙선', short: '경의중앙', mark: ['경의','중앙'], color: '#77C4A3', dark: true },
  '1065': { name: '공항철도', short: '공항', color: '#0090D2' },
  '1067': { name: '경춘선', short: '경춘', color: '#0C8E72' },
  '1075': { name: '수인분당선', short: '수인분당', mark: ['수인','분당'], color: '#FABE00', dark: true },
  '1077': { name: '신분당선', short: '신분당', mark: ['신분','당'], color: '#D4003B' },
  '1081': { name: '경강선', short: '경강', color: '#0054A6' },
  '1092': { name: '우이신설선', short: '우이신설', mark: ['우이','신설'], color: '#B0CE18', dark: true },
  '1093': { name: '서해선', short: '서해', color: '#81A914' },
  '1094': { name: '신림선', short: '신림', color: '#6789CA' },
  '1032': { name: 'GTX-A', short: 'GTX-A', mark: ['GTX','A'], color: '#9A6292' },
};

/** 2호선 순환 열차는 종착역이 '성수'로 표기된다. */
export const LOOP_TERMINAL = '1002000211';
/** 2호선 본선(순환) 역인가. 성수·신정 지선은 다른 열차가 다닌다. */
export const isLoopMain = (id: string) => /^10020002(0[1-9]|[1-3]\d|4[0-3])$/.test(id);
