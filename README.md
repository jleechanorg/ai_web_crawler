# AI Web Crawler MCP Server

A Model Context Protocol (MCP) server that provides Google Docs crawling capabilities by wrapping the existing Python-based crawler.

## Overview

This MCP server acts as a bridge between MCP clients (like Claude Code) and the existing Python Google Docs crawler. Instead of reimplementing the crawling logic in TypeScript, it leverages the proven Python implementation via subprocess execution.

## Features

- **Google Docs Crawling**: Recursively crawl Google Docs and linked documents
- **Markdown Conversion**: Extract and convert content to clean markdown format  
- **MCP Integration**: Expose crawling functionality as MCP tools
- **Result Management**: Retrieve and access crawled content through the MCP interface

## Available Tools

### `crawl_google_docs`
Initiates a crawling operation using the Python crawler.

**Parameters:**
- `url` (required): Google Docs URL to start crawling from
- `max_depth` (optional): Maximum crawl depth (default: 3)
- `output_dir` (optional): Output directory for results (default: "output")
- `delay` (optional): Delay between requests in seconds (default: 1.0)

### `get_crawl_results` 
Retrieves results from the most recent crawl operation.

**Parameters:**
- `output_dir` (optional): Directory to read results from (default: "output")
- `include_combined` (optional): Include combined markdown content (default: true)

## Requirements

- Node.js 18+
- Python 3.x
- Python dependencies (see existing Python crawler requirements)

## Setup

1. Install Node.js dependencies:
```bash
npm install
```

2. Build the TypeScript code:
```bash
npm run build
```

3. Ensure Python crawler dependencies are installed (see existing setup)

## Usage

Start the MCP server:
```bash
npm start
```

The server will listen for MCP requests on stdio and execute the Python crawler as needed.

## Architecture

```
MCP Client (Claude Code)
    ↓ (MCP Protocol)
TypeScript MCP Server
    ↓ (subprocess)
Python Crawler (crawler.py)
    ↓
Google Docs Content → Markdown Files
```

This approach maintains the existing, working Python crawler logic while providing a clean MCP interface for integration with modern AI tooling.