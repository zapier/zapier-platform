import type { ZObject, Bundle, Authentication } from 'zapier-platform-core';

// You want to make a request to an endpoint that is either specifically designed
// to test auth, or one that every user will have access to. eg: `/me`.
// Return the parsed response body. Your connection label can then use any field
// from it directly. eg: `{{username}}`.
const test = async (z: ZObject, bundle: Bundle) => {
  const response = await z.request({
    url: 'https://auth-json-server.zapier-staging.com/me',
  });
  return response.data;
};

export default {
  // "custom" is the catch-all auth type. The user supplies some info and Zapier can
  // make authenticated requests with it
  type: 'custom',

  // Define any input app's auth requires here. The user will be prompted to enter
  // this info when they connect their account.
  fields: [{ key: 'apiKey', label: 'API Key', required: true }],

  // The test method allows Zapier to verify that the credentials a user provides
  // are valid. We'll execute this method whenever a user connects their account for
  // the first time.
  test,

  // This template string can access all the data returned from the auth test. The
  // test returns `response.data`, so your label can use a field directly, like
  // `{{X}}`. This can also be a function that returns a label. That function has
  // the standard args `(z: ZObject, bundle: Bundle)` and data returned from the
  // test can be accessed in `bundle.inputData.X`.
  connectionLabel: '{{username}}',
} satisfies Authentication;
