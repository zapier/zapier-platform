'use strict';

const constants = require('../constants');

const KILL_MAX_LIMIT_RATIO = 0.85;
const BYTES_PER_MIB = 1024 * 1024;

const computeKillMaxLimit = (memorySizeEnv) => {
  const memMb = Number(memorySizeEnv);
  if (Number.isFinite(memMb) && memMb > 0) {
    return Math.floor(memMb * BYTES_PER_MIB * KILL_MAX_LIMIT_RATIO);
  }
  return constants.KILL_MAX_LIMIT;
};

// Capture Lambda's allocated memory at module load so per-invocation event
// environment variables cannot alter the recycle threshold.
const killMaxLimit = computeKillMaxLimit(
  process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE,
);

const zid = Math.round(Math.random() * Math.pow(10, 15)).toString(16);
let zrun = 0;

const checkMemory = (event) => {
  event = event || {};

  let memUsage;

  try {
    memUsage = process.memoryUsage();
  } catch (err) {
    if (err.code === 'EMFILE') {
      console.error(
        'Force killing process by Zapier for too many open file descriptors',
      );

      process.exit(1);
    } else {
      throw err;
    }
  }

  zrun += 1;
  if (!constants.IS_TESTING && !event.calledFromCli) {
    console.log('ZID:', zid, 'pid', 'ZRUN:', zrun, 'RSSMEM:', memUsage);
  }

  if (zrun > constants.KILL_MIN_LIMIT && memUsage.rss > killMaxLimit) {
    // should throw "Process exited before completing request"
    // and a @retry in our stack will attempt again - and this
    // process will get restarted
    console.error('Force killing process by Zapier for memory usage');

    /* eslint no-process-exit: 0 */
    process.exit(1);
  }
};

checkMemory.computeKillMaxLimit = computeKillMaxLimit;

module.exports = checkMemory;
