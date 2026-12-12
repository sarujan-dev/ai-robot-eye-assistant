#!/usr/bin/env bash
# Creates the laptop's private certificate authority (once) and an HTTPS certificate for this laptop.
#
#   scripts/make-certs.sh              # create the CA if missing; (re)issue the server certificate
#   scripts/make-certs.sh 192.168.1.50 # also include extra IP addresses / host names
#
# Output in certs/ (git-ignored):
#   ca.crt      public: install on each tablet once (also offered on the setup page)
#   ca.key      PRIVATE: never leaves this laptop, never copy it to a tablet
#   server.crt / server.key   used by the backend
#
# The CA is name-constrained: it can only vouch for private LAN addresses, localhost and *.local names, so a
# tablet that trusts it still cannot be fooled about any public website, even if the CA key were stolen.
# Re-run after the laptop's IP address changes: the tablets keep trusting the same CA, nothing to reinstall.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p certs
D=certs

if [[ ! -f $D/ca.key || ! -f $D/ca.crt ]]; then
  echo "Creating the local certificate authority (10 years)..."
  openssl req -x509 -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -sha256 -days 3650 \
    -keyout $D/ca.key -out $D/ca.crt -subj "/CN=Robot Eye Assistant local CA ($(hostname))" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:localhost,permitted;DNS:.local" \
    2>/dev/null
  chmod 600 $D/ca.key
  chmod 644 $D/ca.crt
else
  echo "Using the existing certificate authority (certs/ca.crt)."
fi

# Names this laptop is reachable by: its current private IPv4 addresses, localhost, <hostname>.local, and extras.
SAN="DNS:localhost,IP:127.0.0.1,DNS:$(hostname).local"
for ip in $(ip -4 -o addr show scope global | awk '{print $4}' | cut -d/ -f1); do
  if [[ $ip =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.) ]]; then SAN="$SAN,IP:$ip"; fi
done
for extra in "$@"; do
  if [[ $extra =~ ^[0-9.]+$ ]]; then SAN="$SAN,IP:$extra"; else SAN="$SAN,DNS:$extra"; fi
done

echo "Issuing the HTTPS certificate for: $SAN"
openssl req -new -nodes -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 \
  -keyout $D/server.key -out $D/server.csr -subj "/CN=$(hostname).local" 2>/dev/null
cat > $D/server.ext <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=$SAN
EXT
# 397 days: the longest validity Apple and Chrome accept for a server certificate.
openssl x509 -req -in $D/server.csr -CA $D/ca.crt -CAkey $D/ca.key -CAcreateserial -sha256 -days 397 \
  -extfile $D/server.ext -out $D/server.crt 2>/dev/null
rm -f $D/server.csr $D/server.ext
chmod 600 $D/server.key
chmod 644 $D/server.crt
openssl verify -CAfile $D/ca.crt $D/server.crt
echo "Done. Expires: $(openssl x509 -in $D/server.crt -noout -enddate | cut -d= -f2)"
