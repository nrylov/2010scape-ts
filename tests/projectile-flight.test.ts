import { expect, test } from 'bun:test';
import { Flight } from '../src/effects/motion.ts';

test('an arrow keeps its arc pitch at impact however the frames fall', () => {
  const ground = () => 0;
  const flight = new Flight({ x: 64, z: 64, startHeight: 160, groundAtStart: 0, startCycle: 1000, endCycle: 1040, slope: 15, offset: 0, groundFollow: false });
  // 60 fps frames against 20 ms cycles, the last one landing just short of the cycle after arrival
  for (let cycle = 1000.3; cycle < 1040; cycle += 0.8333) flight.advanceTo(cycle, 64 + 640, 64, 160, ground);
  flight.advanceTo(1040.999, 64 + 640, 64, 160, ground);
  expect(flight.x).toBeCloseTo(704, 3);
  expect(flight.h).toBeCloseTo(160, 3);
  expect(Math.abs(flight.pitch)).toBeLessThan(0.45); // about the launch angle of slope 15 (0.37 rad), not straight down
});
