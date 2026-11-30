#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 && ${SUDO_USER:-} == Administrador ]]
home=$(getent passwd "$SUDO_USER" | cut -d: -f6)
ip -o -4 addr show dev wlo1 scope global | grep -Eq 'inet 172\.16\.1\.203/24( |$)'
zone=$(firewall-cmd --get-zone-of-interface=wlo1)
[[ "$zone" =~ ^[[:alnum:]_-]+$ && "$zone" != 'no zone' ]]
[[ -s "$home/smartaccess-fix-panel-http.sh" ]]
bash "$home/smartaccess-fix-panel-http.sh"
rule='rule family=ipv4 source address=172.16.1.0/24 port port=3001 protocol=tcp accept'
if ! firewall-cmd --zone="$zone" --query-rich-rule="$rule" >/dev/null; then
    firewall-cmd --zone="$zone" --add-rich-rule="$rule"
fi
if ! firewall-cmd --permanent --zone="$zone" --query-rich-rule="$rule" >/dev/null; then
    firewall-cmd --permanent --zone="$zone" --add-rich-rule="$rule"
fi
curl -fsS --max-time 4 http://172.16.1.203:3001/api/salud
printf '\nPanel Wi-Fi: http://172.16.1.203:3001\n'
