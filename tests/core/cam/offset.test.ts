import { describe, expect, it } from 'vitest';
import { insideRegion, offsetRegion, polygonArea, region } from '../../../src/core/cam/offset';

const sq = (x0: number, y0: number, s: number) => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
];

describe('영역·오프셋', () => {
  it('섬이 있는 영역: 바깥 CCW, 섬 CW, 안쪽 오프셋', () => {
    const r = region([sq(0, 0, 50), [...sq(20, 20, 10)].reverse()]);
    expect(r).toHaveLength(2);
    const areas = r.map(polygonArea).sort((a, b) => a - b);
    expect(areas[0]).toBeCloseTo(-100, 3);
    expect(areas[1]).toBeCloseTo(2500, 3);
    expect(insideRegion({ x: 5, y: 5 }, r)).toBe(true);
    expect(insideRegion({ x: 25, y: 25 }, r)).toBe(false);
    const o = offsetRegion(r, -5);
    const total = o.reduce((s, p) => s + polygonArea(p), 0);
    // 바깥 40×40, 섬은 둥근 모서리로 커짐: 10×10 + 4·10·5 + π·25
    expect(total).toBeCloseTo(1600 - (100 + 200 + Math.PI * 25), 0);
    expect(offsetRegion(r, -30)).toEqual([]);
  });
});
