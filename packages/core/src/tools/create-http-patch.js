const zlib = require('zlib');
const { URL, urlToHttpOptions } = require('node:url');
const _ = require('lodash');

const { ALLOWED_HTTP_DATA_CONTENT_TYPES, getContentType } = require('./http');

const constants = require('../constants');

const createHttpPatch = (event) => {
  const httpPatch = (object, logger) => {
    const originalRequest = object.request;

    // Important not to reuse logger between calls, because we always destroy
    // the logger at the end of a Lambda call.
    object.zapierLogger = logger;

    // Avoids multiple patching and memory leaks (mostly when running tests locally)
    if (object.patchedByZapier) {
      return;
    }

    object.patchedByZapier = true;

    // Proxy the request method
    object.request = (...args) => {
      const callbackIndex = args.findIndex((arg) => typeof arg === 'function');
      const callback = callbackIndex === -1 ? undefined : args[callbackIndex];
      const [input, maybeOptions] = args;
      const isUrlInput = typeof input === 'string' || input instanceof URL;
      // Preserve an explicitly supplied empty callback slot as well. For
      // request(url, options), the callback belongs in the third argument;
      // for request(options), it belongs in the second argument.
      const callbackArgIndex =
        callbackIndex !== -1
          ? callbackIndex
          : isUrlInput && maybeOptions && typeof maybeOptions === 'object'
            ? 2
            : 1;

      // Node supports both request(options[, callback]) and
      // request(url[, options][, callback]). Normalize URL forms for logging,
      // but keep the original arguments when forwarding the request.
      const options = isUrlInput
        ? {
            ...urlToHttpOptions(input instanceof URL ? input : new URL(input)),
            ...(maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {}),
          }
        : input;

      let requestUrl;
      if (typeof options === 'string') {
        requestUrl = options;
      } else if (typeof options.url === 'string') {
        // XXX: Somehow options.url is available for some requests although
        // http.request doesn't really accept it. Without this else-if, many
        // HTTP requests don't work. Should take a deeper look at this
        // weirdness.
        requestUrl = options.url;
      } else {
        requestUrl =
          options.href ||
          `${options.protocol || 'https:'}//${options.host}${options.path}`;
      }

      const loggerUrl =
        process.env.LOGGING_ENDPOINT || constants.DEFAULT_LOGGING_HTTP_ENDPOINT;

      // Ignore logger requests
      if (requestUrl.indexOf(loggerUrl) !== -1) {
        return originalRequest(...args);
      }

      // Ignore requests made via the request client (z.request)
      if (_.get(options.headers, 'user-agent', []).indexOf('Zapier') !== -1) {
        return originalRequest(...args);
      }

      // Proxy the callback to get the response
      const newCallback = function (response) {
        const chunks = [];

        // Only include request or response data for specific content types
        // which we are able to read in logs and which are not typically too large
        // Limitation: This doesn't capture the request content-type if it's set afterwards, like:
        //   const req = https.request(options, callback);
        //   req.setHeader('Content-Type', 'text/plain');
        const requestContentType = getContentType(options.headers || {});
        const responseContentType = getContentType(response.headers || {});

        const shouldIncludeRequestData =
          ALLOWED_HTTP_DATA_CONTENT_TYPES.has(requestContentType);
        const shouldIncludeResponseData =
          ALLOWED_HTTP_DATA_CONTENT_TYPES.has(responseContentType);

        const sendToLogger = (responseBody) => {
          // Prepare data for GL
          const logData = {
            log_type: 'http',
            // Using a custom request_type to differentiate from z.request() since `request_via_client` is not logged in GL
            request_type: 'patched-devplatform-outbound',
            request_url: requestUrl,
            request_method: options.method || 'GET',
            request_headers: options.headers,
            request_data: shouldIncludeRequestData
              ? options.body || ''
              : '<unsupported format>',
            request_via_client: false,
            response_status_code: response.statusCode,
            response_headers: response.headers,
            response_content: shouldIncludeResponseData
              ? responseBody
              : '<unsupported format>',
          };

          object.zapierLogger(
            `${logData.response_status_code} ${logData.request_method} ${logData.request_url}`,
            logData,
          );
        };

        const logResponse = () => {
          if (!shouldIncludeResponseData) {
            sendToLogger('');
            return;
          }

          // Decode gzip if needed
          if (response.headers['content-encoding'] === 'gzip') {
            const buffer = Buffer.concat(chunks);
            zlib.gunzip(buffer, (err, decoded) => {
              const responseBody = err
                ? 'Could not decode response body.'
                : decoded.toString();

              sendToLogger(responseBody);
            });
          } else {
            const responseBody = _.map(chunks, (chunk) =>
              chunk.toString(),
            ).join('');
            sendToLogger(responseBody);
          }
        };

        if (shouldIncludeResponseData) {
          const originalEmit = response.emit;

          response.emit = function (event, ...args) {
            if (event === 'data') {
              chunks.push(args[0]);
            }
            return originalEmit.apply(this, [event, ...args]);
          };
        }
        response.on('end', logResponse);
        response.on('error', logResponse);

        // If there was a callback, call it now
        if (_.isFunction(callback)) {
          callback.apply(this, arguments);
        }
      };

      const forwardedArgs = args.slice();
      forwardedArgs[callbackArgIndex] = newCallback;

      return originalRequest(...forwardedArgs);
    };
  };

  return httpPatch;
};

module.exports = createHttpPatch;
