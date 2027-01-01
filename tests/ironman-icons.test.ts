import { expect, test } from 'bun:test';
import { iconFor } from '../src/social/client';
import { stripIcon } from '../src/social/names';

test("the server's Ironman rights show their helm, never a staff crown", () => {
    expect([0, 1, 2, 4, 5, 6].map(iconFor)).toEqual(['', '<img=0>', '<img=1>', '<img=4>', '<img=5>', '<img=6>']);
    for (const rights of [0, 1, 2, 4, 5, 6]) expect(stripIcon(`${iconFor(rights)}Zezima`)).toBe('Zezima');
});
