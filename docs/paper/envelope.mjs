// Back of the envelope numbers for DEVELOPER.md. Run: node docs/paper/envelope.mjs
// Prices are an assumption for the arithmetic only (USD per million tokens) and
// must be checked on the provider's page on the day.
const CHARS_PER_TOKEN = 4;
const CLI_OVERHEAD = 1000; // tokens the claude CLI adds per call in safe mode (measured 983 to 1009)
const PRICE = { small: [0.1, 0.5], judge: [2.0, 10.0] };

const tok = (chars) => chars / CHARS_PER_TOKEN;
const answerIn = tok(1500 + 4 * 1200 + 2000); // system, four chunks, question
const verifyIn = tok(1500 + 4 * 1200 + 2000 + 2000); // plus the draft
const judgeIn = tok(6000 + 2000 + 2000 + 8000); // rubric, input, reference, answer cap
const answerOut = 150;
const judgeOut = 80;

function cost(model, tin, tout, overhead = 0) {
  const [pi, po] = PRICE[model];
  return ((tin + overhead) * pi + tout * po) / 1e6;
}

const cases = 20;
const k = 3;
const judgedCases = 5;
const ragCalls = cases * k;
const scCallsTyp = cases * k * 2.5; // draft plus verify, a retry on about one case in four
const scCallsMax = cases * k * 4;
const judgeCalls = judgedCases * k;
const calibCalls = 30 + 10 * 2;

const rows = [
  ['answer call input tokens', answerIn],
  ['verify call input tokens', verifyIn],
  ['judge call input tokens (max)', judgeIn],
  ['rag run cost USD, API', ragCalls * cost('small', answerIn, answerOut)],
  ['rag run cost USD, claude-cli', ragCalls * cost('small', answerIn, answerOut, CLI_OVERHEAD)],
  ['selfcheck run cost USD typical, claude-cli', scCallsTyp * cost('small', (answerIn + verifyIn) / 2, answerOut, CLI_OVERHEAD)],
  ['selfcheck run cost USD max, claude-cli', scCallsMax * cost('small', verifyIn, answerOut, CLI_OVERHEAD)],
  ['judge cost USD per run, claude-cli', judgeCalls * cost('judge', judgeIn, judgeOut, CLI_OVERHEAD)],
  ['calibration cost USD, claude-cli', calibCalls * cost('judge', judgeIn, judgeOut, CLI_OVERHEAD)],
  ['model calls per typical run (rag + judge)', ragCalls + judgeCalls],
  ['model calls per typical run (selfcheck + judge)', scCallsTyp + judgeCalls],
  ['bootstrap draws, 2000 resamples x 200 cases', 2000 * 200],
  ['run JSON bytes, 200 cases x k 3 x 3 KB', 200 * 3 * 3000],
];
for (const [name, value] of rows) {
  console.log(`${name.padEnd(52)} ${Number.isInteger(value) ? value.toLocaleString('en') : value.toFixed(4)}`);
}
