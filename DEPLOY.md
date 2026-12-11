# Deploying Primordia on Ubuntu EC2

## Prerequisites

Ubuntu 22.04 LTS, `t3.small` or larger.  
Security group: inbound **port 80 only** (HTTP) for the public. **Port 22 (SSH) restricted to your own IP** — do not leave it open to 0.0.0.0/0. In the AWS console: EC2 → Security Groups → Inbound → SSH source = `My IP`.

## 1 — Install Docker

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker ubuntu
newgrp docker
```

## 2 — Clone and start

```bash
git clone https://github.com/YOUR_ORG/primordia.git
cd primordia
docker compose up -d --build
```

The build takes ~60 s on first run (npm install inside the image).

## 3 — Verify

```bash
# Health check
curl http://localhost/health        # → {"ok":true}

# Or by public IP
curl http://$(curl -s ifconfig.me)/health
```

Open `http://<public-ip>/` in a browser for single-player,  
`http://<public-ip>/lobby.html` for multiplayer.

## 4 — Logs

```bash
docker compose logs -f app          # Node server logs
docker compose logs -f nginx        # Nginx access/error logs
```

## 5 — Updates

```bash
git pull
docker compose up -d --build
```

## 6 — Stop

```bash
docker compose down
```

## Notes

- Port 80 is the only inbound port needed (nginx terminates HTTP and proxies WebSocket).
- Socket.IO long-polling and WebSocket upgrades both work through the nginx config.
- `proxy_read_timeout 3600s` keeps multiplayer connections alive during long matches.
- The Node process itself is not exposed publicly; only nginx is on port 80.
- For TLS, add a Certbot sidecar service and update nginx.conf to listen on 443.
