const channel = process.env.UPDATE_CHANNEL || 'stable';
const id = require('./scripts/channels.cjs')[channel];
const { publisherName } = require('./update.config.json');
const env = process.env;

/** First configured method wins; with none, the build is unsigned. A .pfx is picked up from CSC_LINK. */
function signing() {
  if (env.WINDOWS_SIGN_COMMAND) {
    return { signtoolOptions: { sign: './scripts/sign.cjs', signingHashAlgorithms: ['sha256'] } };
  }
  if (env.AZURE_SIGNING_ACCOUNT) {
    return {
      azureSignOptions: {
        endpoint: env.AZURE_SIGNING_ENDPOINT,
        codeSigningAccountName: env.AZURE_SIGNING_ACCOUNT,
        certificateProfileName: env.AZURE_SIGNING_PROFILE,
        publisherName,
      },
    };
  }
  return { signtoolOptions: { signingHashAlgorithms: ['sha256'] } };
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: id.appId,
  productName: id.productName,
  extraMetadata: { name: id.name, productName: id.productName, ...(env.APP_VERSION && { version: env.APP_VERSION }) },
  directories: { output: 'release', buildResources: 'build' },
  files: ['dist/**', 'package.json'],
  asar: true,
  electronLanguages: ['en-US', 'en-GB'],
  publish: null,
  // Blocks known ways of turning a signed Electron app into a launcher for other code.
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    enableCookieEncryption: true,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.ico',
    requestedExecutionLevel: 'asInvoker',
    forceCodeSigning: env.REQUIRE_SIGNING === 'true',
    ...signing(),
  },
  nsis: {
    oneClick: true,
    perMachine: false, // installs for the current user, so no administrator rights are needed
    allowElevation: false,
    packElevateHelper: false,
    include: 'build/installer.nsh',
    artifactName: '${name}-${version}-setup.${ext}',
    differentialPackage: false,
    deleteAppDataOnUninstall: false,
  },
  linux: { target: 'dir', executableName: id.name }, // used only by the automated tests
};
