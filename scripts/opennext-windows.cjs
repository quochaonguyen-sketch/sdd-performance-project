const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");
const { dirname, resolve } = require("node:path");

const symlinkSync = fs.symlinkSync;
fs.symlinkSync = (target, link, type) => {
  try {
    return symlinkSync(target, link, type);
  } catch (error) {
    // OpenNext links traced package directories. A junction works without symlink privileges.
    if (error.code !== "EPERM") throw error;
    const directory = resolve(dirname(link), target);
    if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw error;
    return symlinkSync(directory, link, "junction");
  }
};
syncBuiltinESMExports();
