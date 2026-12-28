const cwd = '/home/forge/smartpay.mernettechnologies.com/current';

module.exports = {
  apps: [
    { name: 'smartpay-api', script: 'server.js', cwd },
    { name: 'smartpay-poller', script: 'poller.js', cwd },
  ],
};