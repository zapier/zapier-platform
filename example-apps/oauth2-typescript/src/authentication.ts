import type { ZObject, Bundle, Authentication } from 'zapier-platform-core';

const getAccessToken = async (z: ZObject, bundle: Bundle) => {
  const response = await z.request({
    url: 'https://auth-json-server.zapier-staging.com/oauth/access-token',
    method: 'POST',
    body: {
      client_id: process.env.CLIENT_ID,
      client_secret: process.env.CLIENT_SECRET,
      grant_type: 'authorization_code',
      code: bundle.inputData.code,

      // Extra data can be pulled from the querystring. For instance:
      // 'accountDomain': bundle.cleanedRequest.querystring.accountDomain
    },
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });

  // If you're using core v9.x or older, you should call response.throwForStatus()
  // or verify response.status === 200 before you continue.

  // This function should return `access_token`.
  // If your app does an app refresh, then `refresh_token` should be returned here
  // as well
  return {
    access_token: response.data.access_token,
    refresh_token: response.data.refresh_token,
  };
};

const refreshAccessToken = async (z: ZObject, bundle: Bundle) => {
  const response = await z.request({
    url: 'https://auth-json-server.zapier-staging.com/oauth/refresh-token',
    method: 'POST',
    body: {
      client_id: process.env.CLIENT_ID,
      client_secret: process.env.CLIENT_SECRET,
      grant_type: 'refresh_token',
      refresh_token: bundle.authData.refresh_token,
    },
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });

  // If you're using core v9.x or older, you should call response.throwForStatus()
  // or verify response.status === 200 before you continue.

  // This function should return `access_token`.
  // If the refresh token stays constant, no need to return it.
  // If the refresh token does change, return it here to update the stored value in
  // Zapier
  return {
    access_token: response.data.access_token,
    refresh_token: response.data.refresh_token,
  };
};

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
  // OAuth2 is a web authentication standard. There are a lot of configuration
  // options that will fit most any situation.
  type: 'oauth2',
  oauth2Config: {
    authorizeUrl: {
      url: 'https://auth-json-server.zapier-staging.com/oauth/authorize',
      params: {
        client_id: '{{process.env.CLIENT_ID}}',
        state: '{{bundle.inputData.state}}',
        redirect_uri: '{{bundle.inputData.redirect_uri}}',
        response_type: 'code',
      },
    },
    getAccessToken,
    refreshAccessToken,
    autoRefresh: true,
  },

  // Define any input app's auth requires here. The user will be prompted to enter
  // this info when they connect their account.
  fields: [],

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
