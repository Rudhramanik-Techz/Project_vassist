import test from 'node:test';
import assert from 'node:assert/strict';

test('reads the waiting time from a Groq rate limit message', async () => {
  const { waitSeconds } = await import('../src/agent.js');
  assert.equal(waitSeconds('Please try again in 17.545714285s. Need more'), 18);
  assert.equal(waitSeconds('Please try again in 1m26.4s.'), 87);
  assert.equal(waitSeconds('Please try again in 2h3m0s.'), 7380);
  assert.equal(waitSeconds('Please try again in 350ms.'), 20);
  assert.equal(waitSeconds('something else'), 20);
});
