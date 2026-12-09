'use strict';

// Keeps the built-in objects of a warm Lambda process as they were once the
// app's code had loaded, so that one invocation does not change them for the
// next.
//
//  - lockBuiltins() stops properties from being added to the prototypes
//    below, and their parent from being changed.
//  - checkBuiltins() ends the process if one of these built-ins, or one of the
//    functions they hold (`Object.keys`, `Array.prototype.map`), has lost a
//    property, or holds a value in place of a function. Making them read-only
//    instead would break ordinary code: a read-only `toString` on the
//    prototype makes `obj.toString = ...` fail on every object, and a
//    function that cannot be added to cannot be polyfilled.
//
// A function put in place of a built-in, or added to one, is the app's own
// change (a polyfill, instrumentation, a test spy) and is left alone, unless
// it is one of the built-ins themselves.
const NAMES = ['Object', 'Function', 'Array', 'String', 'Number', 'Boolean'];

// Taken now: a later invocation may have replaced them.
const { getOwnPropertyDescriptor, getPrototypeOf, preventExtensions, is } =
  Object;
const { ownKeys, apply } = Reflect;
const { has } = Set.prototype;
const toString = String;

// What was there when the built-ins were locked:
// [{ holder, label, parent, keys: [key], values: { key: value } }]
const held = [];
// Every built-in in `held`, to tell one of them from a function the app wrote.
const remembered = new Set();
let locked = false;

const remember = (holder, label) => {
  const keys = ownKeys(holder);
  // No prototype, so that a key is in `values` only if put there.
  // Holds the properties that are plain values, not the accessors.
  const values = { __proto__: null };
  for (const key of keys) {
    const descriptor = getOwnPropertyDescriptor(holder, key);
    if ('value' in descriptor) {
      values[key] = descriptor.value;
    }
  }
  held.push({ holder, label, parent: getPrototypeOf(holder), keys, values });
};

// Call once the app's code has loaded and before any of it runs. Earlier
// would break libraries that add to built-ins while loading.
const lockBuiltins = () => {
  if (locked) {
    return;
  }
  locked = true;

  const builtins = [];
  for (const name of NAMES) {
    builtins.push([global[name], name]);
    builtins.push([global[name].prototype, `${name}.prototype`]);
  }

  for (const [builtin, label] of builtins) {
    remembered.add(builtin);
    remember(builtin, label);
  }

  for (const [builtin, label] of builtins) {
    for (const key of ownKeys(builtin)) {
      const { value } = getOwnPropertyDescriptor(builtin, key);
      if (typeof value === 'function' && !remembered.has(value)) {
        remembered.add(value);
        remember(value, `${label}.${toString(key)}`);
      }
    }
  }

  for (const name of NAMES) {
    preventExtensions(global[name].prototype);
  }
};

// True for anything other than a function the app's own code wrote.
const isData = (value) =>
  typeof value !== 'function' || apply(has, remembered, [value]);

// Returns the names of built-ins that are no longer what they were when
// locked, other than by the app's own code.
const findChangedBuiltins = () => {
  const changed = [];
  // No array or object methods here: they are among the things being checked.
  for (let i = 0; i < held.length; i++) {
    const { holder, label, parent, keys, values } = held[i];

    const parentNow = getPrototypeOf(holder);
    if (parentNow !== parent && isData(parentNow)) {
      changed[changed.length] = `${label}.__proto__`;
    }

    for (let j = 0; j < keys.length; j++) {
      const key = keys[j];
      const descriptor = getOwnPropertyDescriptor(holder, key);
      const wasValue = key in values;
      if (
        // removed
        !descriptor ||
        ('value' in descriptor
          ? // holds a value that it did not hold
            isData(descriptor.value) &&
            !(wasValue && is(descriptor.value, values[key]))
          : // was a value, and is now an accessor with nothing to read
            wasValue && typeof descriptor.get !== 'function')
      ) {
        changed[changed.length] = `${label}.${toString(key)}`;
      }
    }

    // Same number of keys, and none removed above, means none was added.
    const keysNow = ownKeys(holder);
    for (let j = 0; keysNow.length !== keys.length && j < keysNow.length; j++) {
      const key = keysNow[j];
      let known = false;
      for (let k = 0; k < keys.length && !known; k++) {
        known = keys[k] === key;
      }
      if (!known) {
        // added
        const descriptor = getOwnPropertyDescriptor(holder, key);
        if ('value' in descriptor && isData(descriptor.value)) {
          changed[changed.length] = `${label}.${toString(key)}`;
        }
      }
    }
  }
  return changed;
};

// Call at the start of every invocation, before anything else.
const checkBuiltins = () => {
  const changed = findChangedBuiltins();
  if (changed.length > 0) {
    // Same as checkMemory: the backend sees "Process exited before completing
    // request", tries again, and the retry gets a new process.
    let names = changed[0];
    for (let i = 1; i < changed.length; i++) {
      names += ', ' + changed[i];
    }
    try {
      console.error(
        'Force killing process by Zapier for changed built-ins: ' + names,
      );
    } finally {
      // Writing the message can fail once a built-in it uses has changed.
      /* eslint no-process-exit: 0 */
      process.exit(1);
    }
  }
};

module.exports = { lockBuiltins, checkBuiltins, findChangedBuiltins };
