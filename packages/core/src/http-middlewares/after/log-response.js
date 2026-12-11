'use strict';

const stream = require('stream');

const { PARSED_JSON_CONTENT, PARSED_JSON_DATA } = require('../../constants');

// Prepare a request/reponse to be logged to the backend.
// Generally respects the "Zapier" request and resp object format.
const prepareRequestLog = (req, resp) => {
  req = req || {};
  resp = resp || {};

  let responseBody;
  if (!req.raw) {
    if (typeof resp.content !== 'string') {
      responseBody = JSON.stringify(resp.content);
    } else {
      responseBody = resp.content;
    }
  } else {
    responseBody = '<probably streaming data>';
  }

  let requestBody = req.body;
  if (requestBody instanceof stream) {
    // Avoid JSON.stringify form data or any streams
    requestBody = '<streaming data>';
  }

  const data = {
    log_type: 'http',
    request_type: 'devplatform-outbound',
    request_url: req.url,
    request_method: req.method || 'GET',
    request_headers: req.headers,
    request_data: requestBody,
    request_via_client: true,
    response_status_code: resp.status,
    response_headers: resp.headers,
    response_content: responseBody,
  };

  if (req._requestStart) {
    data.request_duration_ms = new Date() - req._requestStart;
  }

  if (req.url && req.url.indexOf('?') !== -1) {
    data.request_url = req.url.split('?')[0];
    data.request_params = req.url.split('?').slice(1).join('?');
  }

  if (
    !req.raw &&
    typeof resp.content === 'string' &&
    PARSED_JSON_CONTENT in resp &&
    resp[PARSED_JSON_CONTENT] === resp.content
  ) {
    Object.defineProperties(data, {
      [PARSED_JSON_CONTENT]: { value: resp.content, enumerable: false },
      [PARSED_JSON_DATA]: { value: resp[PARSED_JSON_DATA], enumerable: false },
    });
  }

  return {
    message: `${data.response_status_code} ${data.request_method} ${data.request_url}`,
    data,
  };
};

/*
   Log a response and it's original request to our logger.
*/
const logResponse = (resp) => {
  const logger = resp.request.input._zapier.logger;
  const logs = prepareRequestLog(resp.request, resp);

  let infoMsg = `Received ${resp.status} code from ${resp.request.url}`;
  if (logs.data.request_duration_ms) {
    infoMsg += ` after ${logs.data.request_duration_ms}ms`;
  }

  const whatHappened = resp.request.input._zapier.whatHappened;
  whatHappened.push(infoMsg);
  whatHappened.push(
    `Received content "${String(logs.data.response_content).substr(0, 100)}"`,
  );

  // steamroll any results/errors with org response!
  return logger(logs.message, logs.data)
    .then(() => resp)
    .catch(() => resp);
};

module.exports = { logResponse, prepareRequestLog };
