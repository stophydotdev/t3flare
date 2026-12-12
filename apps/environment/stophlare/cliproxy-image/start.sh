# The CliProxy DO copies the logins from R2 into the auth dir, then creates /tmp/logins-ready.
mkdir -p /root/.cli-proxy-api
while [ ! -e /tmp/logins-ready ]; do sleep 0.2; done
cd /CLIProxyAPI && exec ./CLIProxyAPI
