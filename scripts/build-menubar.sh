#!/usr/bin/env bash
set -euo pipefail

mkdir -p .tokenscope/bin
swiftc -O -framework AppKit menubar/TokenScopeMenuBar.swift -o .tokenscope/bin/TokenScopeMenuBar
echo "Built .tokenscope/bin/TokenScopeMenuBar"
