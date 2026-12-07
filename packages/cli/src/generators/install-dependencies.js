const path = require('path');

const { isFileCommitted } = require('../utils/esm-wrapper');
const { runCommand } = require('../utils/misc');
const { getPackageManager } = require('../utils/package-manager');

/**
 * Installs the dependencies after `init` or `pull` wrote files, if the commit
 * created or changed the package.json in the current directory. Yeoman did
 * this for us, and only for the current directory, so `zapier-platform init .`
 * and `zapier-platform pull` install, but `zapier-platform init my-app` does
 * not.
 * @param {object} editor the mem-fs-editor instance that was committed
 * @param {object} [options]
 * @param {Function} [options.run] runs a command, like `runCommand` from
 * utils/misc
 * @returns {Promise<boolean>} true if the dependencies were installed
 */
const installDependencies = async (editor, { run = runCommand } = {}) => {
  const cwd = process.cwd();
  const packageJson = editor.store.get(path.join(cwd, 'package.json'));
  if (!(await isFileCommitted(packageJson))) {
    return false;
  }

  const { executable } = await getPackageManager();
  console.log(
    `\nRunning ${executable} install for you to install the required dependencies.`,
  );
  try {
    await run(executable, ['install'], { cwd, stdio: 'inherit' });
  } catch (err) {
    // With inherited output, the error carries no message of its own
    throw new Error(
      `\`${executable} install\` failed. The files were written. Fix the error above, then run \`${executable} install\` again.`,
      { cause: err },
    );
  }
  return true;
};

module.exports = {
  installDependencies,
};
