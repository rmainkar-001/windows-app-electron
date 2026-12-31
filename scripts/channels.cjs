/**
 * Each channel is a separate app that installs side by side with the others.
 * Names must not be prefixes of one another: the Windows installer closes every process whose path
 * starts with its install folder, so "my-windows-app" would also close "my-windows-app-staging".
 */
module.exports = {
  stable: { name: 'my-windows-app', productName: 'MyWindowsApp', appId: 'com.example.mywindowsapp' },
  staging: { name: 'staging-my-windows-app', productName: 'MyWindowsApp Staging', appId: 'com.example.mywindowsapp.staging' },
  development: { name: 'dev-my-windows-app', productName: 'MyWindowsApp Dev', appId: 'com.example.mywindowsapp.dev' },
};
