// The PRNG moved next to the code that uses it at runtime (the puzzle
// generator); the checks keep importing it from here.
export { pick, seededRandom } from '../random';
