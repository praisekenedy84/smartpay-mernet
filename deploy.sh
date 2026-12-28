#!/bin/bash
# SmartPay Dashboard — Deploy Script
# Run this on your VPS

set -e

echo "==> Installing dependencies..."
npm install

echo "==> Set up an HTTPS proxy to 127.0.0.1:3000 for browser and feed traffic."

echo "==> Starting SmartPay and the central sync worker..."
node server.js
