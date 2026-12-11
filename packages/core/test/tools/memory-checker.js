'use strict';

require('should');

const checkMemory = require('../../src/tools/memory-checker');
const { KILL_MAX_LIMIT } = require('../../src/constants');

const MIB = 1024 * 1024;

describe('memory checker', () => {
  describe('computeKillMaxLimit', () => {
    const { computeKillMaxLimit } = checkMemory;

    it('should scale to 85% of AWS_LAMBDA_FUNCTION_MEMORY_SIZE', () => {
      computeKillMaxLimit('256').should.eql(Math.floor(256 * MIB * 0.85));
      computeKillMaxLimit('512').should.eql(Math.floor(512 * MIB * 0.85));
      computeKillMaxLimit('1024').should.eql(Math.floor(1024 * MIB * 0.85));
      computeKillMaxLimit('1536').should.eql(Math.floor(1536 * MIB * 0.85));
    });

    it('should fall back to KILL_MAX_LIMIT when the env var is unset or invalid', () => {
      computeKillMaxLimit(undefined).should.eql(KILL_MAX_LIMIT);
      computeKillMaxLimit('').should.eql(KILL_MAX_LIMIT);
      computeKillMaxLimit('0').should.eql(KILL_MAX_LIMIT);
      computeKillMaxLimit('-128').should.eql(KILL_MAX_LIMIT);
      computeKillMaxLimit('not-a-number').should.eql(KILL_MAX_LIMIT);
    });
  });
});
