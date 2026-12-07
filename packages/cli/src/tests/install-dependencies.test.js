const fs = require('fs-extra');
const os = require('os');
const path = require('path');

const { expect } = require('chai');

const { commitFiles } = require('../generators/commit-files');
const { installDependencies } = require('../generators/install-dependencies');
const { createFileEditor } = require('../utils/esm-wrapper');

describe('installDependencies', () => {
  let origCwd;
  let tmpDir;
  let editor;
  let commands;

  const tmpPath = (...paths) => path.join(tmpDir, ...paths);

  const fakeRun = async (command, args, options) => {
    commands.push({ command, args, cwd: options.cwd });
  };

  const neverAsk = async () => {
    throw new Error('Should not have prompted');
  };

  const commitAndInstall = async (prompt = neverAsk) => {
    await commitFiles(editor, { prompt });
    return installDependencies(editor, { run: fakeRun });
  };

  beforeEach(async () => {
    origCwd = process.cwd();
    // The real path, because process.cwd() reports it that way
    tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'zapier-install-')),
    );
    process.chdir(tmpDir);
    editor = await createFileEditor();
    commands = [];
  });

  afterEach(() => {
    process.chdir(origCwd);
    fs.removeSync(tmpDir);
  });

  it('should install after a commit creates package.json in the current directory', async () => {
    editor.write(tmpPath('package.json'), '{}');

    const installed = await commitAndInstall();

    expect(installed).to.equal(true);
    expect(commands).to.deep.equal([
      { command: 'npm', args: ['install'], cwd: tmpDir },
    ]);
  });

  it('should use the package manager the project already uses', async () => {
    fs.writeFileSync(tmpPath('pnpm-lock.yaml'), '');
    editor.write(tmpPath('package.json'), '{}');

    await commitAndInstall();

    expect(commands.map((c) => c.command)).to.deep.equal(['pnpm']);
  });

  it('should install after a commit changes package.json', async () => {
    fs.writeFileSync(tmpPath('package.json'), '{"name":"old"}');
    editor.write(tmpPath('package.json'), '{"name":"new"}');

    const installed = await commitAndInstall(async () => ({
      action: 'write',
    }));

    expect(installed).to.equal(true);
    expect(commands).to.have.length(1);
  });

  it('should not install when package.json has the same contents', async () => {
    fs.writeFileSync(tmpPath('package.json'), '{}');
    editor.write(tmpPath('package.json'), '{}');

    const installed = await commitAndInstall();

    expect(installed).to.equal(false);
    expect(commands).to.deep.equal([]);
  });

  it('should not install when the user keeps the existing package.json', async () => {
    fs.writeFileSync(tmpPath('package.json'), '{"name":"old"}');
    editor.write(tmpPath('package.json'), '{"name":"new"}');

    const installed = await commitAndInstall(async () => ({
      action: 'skip',
    }));

    expect(installed).to.equal(false);
    expect(commands).to.deep.equal([]);
  });

  it('should not install for a package.json in another directory', async () => {
    editor.write(tmpPath('my-app', 'package.json'), '{}');

    const installed = await commitAndInstall();

    expect(installed).to.equal(false);
    expect(commands).to.deep.equal([]);
  });

  it('should say what to do when the install fails', async () => {
    editor.write(tmpPath('package.json'), '{}');
    await commitFiles(editor, { prompt: neverAsk });

    let error;
    try {
      await installDependencies(editor, {
        run: async () => {
          throw new Error('');
        },
      });
    } catch (err) {
      error = err;
    }

    expect(error.message).to.equal(
      '`npm install` failed. The files were written. Fix the error above, then run `npm install` again.',
    );
  });
});
