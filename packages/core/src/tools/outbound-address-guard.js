'use strict';

// Refuses requests to link-local, loopback and unspecified addresses before
// they are sent: on the first request, on every redirect hop, and when a host
// name resolves to one of them.
//
// Link-local addresses are refused everywhere. Loopback and unspecified
// addresses are refused only inside Lambda, so that a developer can still
// call a server on their own machine in local runs and tests. Private
// network ranges are not refused here: functions in a VPC pool reach those
// on purpose.

const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');

const DISALLOWED_ADDRESS_MESSAGE =
  'Request blocked: it targets a disallowed address (loopback, link-local or unspecified).';

const isInsideLambda = () =>
  Boolean(
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.AWS_LAMBDA_FUNCTION_VERSION,
  );

const classifyIPv4Parts = (parts) => {
  const [a, b] = parts;
  if (a === 127) {
    return 'loopback';
  }
  if (a === 0) {
    return 'unspecified';
  }
  if (a === 169 && b === 254) {
    return 'link-local';
  }
  return null;
};

const parseIPv4 = (address) => {
  const parts = address.split('.').map((part) => Number(part));
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return null;
  }
  return parts;
};

// Returns the eight 16-bit groups of an IPv6 address, or null.
const parseIPv6 = (address) => {
  let text = address;

  // A trailing dotted IPv4 part (::ffff:127.0.0.1) becomes two groups.
  const lastColon = text.lastIndexOf(':');
  const tail = text.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) {
      return null;
    }
    const high = ((v4[0] << 8) | v4[1]).toString(16);
    const low = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) {
    return null;
  }

  const groups = [...head, ...new Array(missing).fill('0'), ...rest].map(
    (group) => (/^[0-9a-f]{1,4}$/i.test(group) ? parseInt(group, 16) : NaN),
  );
  return groups.some((group) => Number.isNaN(group)) ? null : groups;
};

const classifyIPv6Groups = (groups) => {
  const firstFiveAreZero = groups.slice(0, 5).every((group) => group === 0);

  if (firstFiveAreZero && (groups[5] === 0xffff || groups[5] === 0)) {
    if (groups[5] === 0 && groups[6] === 0) {
      if (groups[7] === 0) {
        return 'unspecified';
      }
      if (groups[7] === 1) {
        return 'loopback';
      }
    }
    // An IPv4 address carried inside an IPv6 one.
    return classifyIPv4Parts([
      groups[6] >> 8,
      groups[6] & 0xff,
      groups[7] >> 8,
      groups[7] & 0xff,
    ]);
  }

  if ((groups[0] & 0xffc0) === 0xfe80) {
    return 'link-local';
  }
  return null;
};

// Says what kind of disallowed address this is, or null when it is neither
// an IP address nor one of the kinds this guard knows.
const classifyAddress = (address) => {
  let text = String(address || '').trim();
  if (text.startsWith('[') && text.endsWith(']')) {
    text = text.slice(1, -1);
  }
  const zoneIndex = text.indexOf('%');
  if (zoneIndex !== -1) {
    text = text.slice(0, zoneIndex);
  }

  const family = net.isIP(text);
  if (family === 4) {
    return classifyIPv4Parts(parseIPv4(text));
  }
  if (family === 6) {
    const groups = parseIPv6(text);
    return groups ? classifyIPv6Groups(groups) : null;
  }
  return null;
};

const isLocalhostName = (hostname) => {
  const name = String(hostname || '')
    .toLowerCase()
    .replace(/\.$/, '');
  return name === 'localhost' || name.endsWith('.localhost');
};

const isDisallowedKind = (kind) => {
  if (kind === 'link-local') {
    return true;
  }
  if (kind === 'loopback' || kind === 'unspecified') {
    return isInsideLambda();
  }
  return false;
};

// True when the host of a URL, as written, must not be called.
const isDisallowedHost = (hostname) => {
  if (isLocalhostName(hostname)) {
    return isDisallowedKind('loopback');
  }
  return isDisallowedKind(classifyAddress(hostname));
};

const createDisallowedAddressError = () => {
  const err = new Error(DISALLOWED_ADDRESS_MESSAGE);
  err.code = 'EDISALLOWEDADDRESS';
  return err;
};

// Same signature as dns.lookup. Fails when the name resolves to a
// disallowed address, so that the check also covers host names.
const guardedLookup = (hostname, options, callback) => {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  dns.lookup(hostname, options, (err, address, family) => {
    if (err) {
      callback(err);
      return;
    }
    const addresses = Array.isArray(address)
      ? address.map((entry) => entry.address)
      : [address];
    if (addresses.some((entry) => isDisallowedKind(classifyAddress(entry)))) {
      callback(createDisallowedAddressError());
      return;
    }
    callback(null, address, family);
  });
};

// The agent for a request that passes none: Node's shared global agent, read
// at the time of the request, which is what such a request used before this
// guard. An app that replaces or configures it (a proxy, a CA) keeps that.
// createGuardedAgent adds the guarded lookup to it, so other users of the
// global agent in this process get the same check.
const getDefaultAgent = (protocol) =>
  protocol === 'https:' ? https.globalAgent : http.globalAgent;

// The host of a URL after the standard URL parser has normalised it, so that
// number forms such as 2130706433 or 0x7f.1 become 127.0.0.1.
const normalizedHostname = (urlLike) => {
  const href = typeof urlLike === 'string' ? urlLike : urlLike && urlLike.href;
  try {
    return new URL(href).hostname;
  } catch (err) {
    const hostname = (urlLike && urlLike.hostname) || '';
    try {
      return new URL(`http://${hostname}`).hostname;
    } catch (err2) {
      return hostname;
    }
  }
};

// Returns an agent option for node-fetch, which calls it for the first
// request and for every redirect hop, before anything is sent.
const createGuardedAgent = (originalAgent) => (parsedURL) => {
  if (isDisallowedHost(normalizedHostname(parsedURL))) {
    throw createDisallowedAddressError();
  }

  const agent =
    (typeof originalAgent === 'function'
      ? originalAgent(parsedURL)
      : originalAgent) || getDefaultAgent(parsedURL.protocol);

  // Agents that bring their own lookup, or that do not use Node's
  // connection options, only get the check of the host as written.
  if (agent.options && !agent.options.lookup) {
    agent.options.lookup = guardedLookup;
  }
  return agent;
};

module.exports = {
  DISALLOWED_ADDRESS_MESSAGE,
  classifyAddress,
  createGuardedAgent,
  getDefaultAgent,
  guardedLookup,
  isDisallowedHost,
};
