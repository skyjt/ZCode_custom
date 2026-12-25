#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
exec ./python/bin/python3 -I -B smoke.py
