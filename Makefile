.PHONY: dev build build-linux build-windows check clean clean-all help

help:
	@echo "Available commands:"
	@echo "  make dev          - Start Vite and Electron"
	@echo "  make build        - Build the frontend"
	@echo "  make build-linux  - Build a Linux x64 AppImage"
	@echo "  make build-windows - Build a Windows x64 NSIS installer"
	@echo "  make check        - Run TypeScript and frontend build checks"
	@echo "  make clean        - Remove frontend and Electron build output"
	@echo "  make clean-all    - Also remove node_modules"

dev:
	npm run dev

build:
	npm run build

build-linux:
	npm run package:linux

build-windows:
	npm run package:windows

check:
	npm run check

clean:
	rm -rf dist release

clean-all: clean
	rm -rf node_modules
