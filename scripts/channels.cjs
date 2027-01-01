/**
 * Each channel is a separate app that installs side by side with the others.
 * Names must not be prefixes of one another: the Windows installer closes every process whose path
 * starts with its install folder, so "rozbill" would also close "rozbill-staging".
 */
module.exports = {
  stable: { name: 'rozbill', productName: 'RozBill', appId: 'com.rozbill.pos' },
  staging: { name: 'staging-rozbill', productName: 'RozBill Staging', appId: 'com.rozbill.pos.staging' },
  development: { name: 'dev-rozbill', productName: 'RozBill Dev', appId: 'com.rozbill.pos.dev' },
};
