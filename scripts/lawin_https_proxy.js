#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");

const root = path.join(__dirname, "..");
const certPath = process.env.LAWIN_HTTPS_CERT || path.join(root, "certs", "lawin-server.crt");
const keyPath = process.env.LAWIN_HTTPS_KEY || path.join(root, "certs", "lawin-server.key");
const listenPort = Number(process.env.LAWIN_HTTPS_PORT || 443);
const targetHost = process.env.LAWIN_TARGET_HOST || "127.0.0.1";
const targetPort = Number(process.env.LAWIN_TARGET_PORT || 3551);
const verbose = process.env.LAWIN_PROXY_VERBOSE === "1";

if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
  console.error("Missing TLS certificate or key.");
  console.error(`Expected cert: ${certPath}`);
  console.error(`Expected key:  ${keyPath}`);
  process.exit(1);
}

const tlsOptions = {
  cert: fs.readFileSync(certPath),
  key: fs.readFileSync(keyPath),
};

const server = https.createServer(tlsOptions, (req, res) => {
  if (verbose) {
    const hostHeader = req.headers.host || "-";
    console.log(`[proxy] ${req.method} ${hostHeader}${req.url}`);
  }
  const proxyReq = http.request(
    {
      host: targetHost,
      port: targetPort,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (proxyRes) => {
      if (verbose) {
        console.log(`[proxy] <- ${proxyRes.statusCode || 0} ${req.method} ${req.url}`);
      }
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", (err) => {
    if (verbose) {
      console.error(`[proxy] !! ${req.method} ${req.url}: ${err.message}`);
    }
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "proxy_error",
        message: err.message,
      })
    );
  });

  req.pipe(proxyReq);
});

server.on("error", (err) => {
  console.error(`HTTPS proxy failed on port ${listenPort}: ${err.message}`);
  process.exit(1);
});

server.listen(listenPort, () => {
  console.log(`Lawin HTTPS proxy listening on ${listenPort} -> http://${targetHost}:${targetPort}`);
});
