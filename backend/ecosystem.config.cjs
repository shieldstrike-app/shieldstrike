/**
 * PM2 production process configuration for ShieldStrike Zero-PII Backend on Hetzner.
 * Runs in fork mode bound to 127.0.0.1:4000 behind Nginx.
 *
 * Weekly blocklist compiler cron example (crontab -e):
 *   15 3 * * 0 cd /var/www/shieldstrike/backend && /usr/bin/npm run compile:blocklist >> /var/log/shieldstrike-compiler.log 2>&1
 */
module.exports = {
  apps: [
    {
      name: 'shieldstrike-api',
      script: './dist/src/server.js',
      cwd: __dirname,
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '384M',
      kill_timeout: 15000,
      listen_timeout: 8000,
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 4000,
      },
    },
  ],
};
