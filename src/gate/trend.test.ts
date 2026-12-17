import { describe, expect, it } from "vitest";

import { fitChannel, rolling, trendOf } from "./trend.ts";

const DAY = 24 * 3_600_000;
const at = (index: number) => new Date(Date.UTC(2026, 10, 1) + index * DAY).toISOString();
const line = (values: readonly number[]) => values.map((value, index) => ({ at: at(index), value }));

describe("the trend channel", () => {
    it("fits the median slope of every pair and a band holding 8 of 10 points", () => {
        const channel = fitChannel(line([0, 1, 2, 3, 4, 5, 6, 7, 8, 30]));

        expect(channel?.slopePerDay).toBe(1);
        expect([channel?.intercept, channel?.low, channel?.high]).toEqual([0, 0, 0]);
    });

    it("keeps a steady climb inside the channel and marks a jump above it as worse and a fall below as better", () => {
        const climbing = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
        const garden = at(10);

        expect(trendOf(line(climbing), garden, 10, 5).off).toBeNull();
        expect(trendOf(line([...climbing.slice(0, 14), 40]), garden, 10, 5).off).toBe("worse");
        expect(trendOf(line([...climbing.slice(0, 14), -5]), garden, 10, 5).off).toBe("better");
        expect(trendOf(line([...climbing.slice(0, 14), 40]), garden, 9, 5)).toMatchObject({ channel: null, off: null });
        expect(trendOf(line([...climbing.slice(0, 14), 40]), null, 15, 0)).toMatchObject({ channel: null, off: null });
    });

    it("rolls over the last five items up to each day from the fifth on", () => {
        const items = [1, 2, 3, 4, 5, 6].map((value, index) => ({ at: at(index * 2), value }));

        const points = rolling(items, Date.parse(at(0)), Date.parse(at(10)), (last) => last.reduce((sum, item) => sum + item.value, 0));

        expect(points.map((point) => point.value)).toEqual([15, 15, 20]);
    });
});
