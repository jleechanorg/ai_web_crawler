# AI Web Crawler MCP Server

A Model Context Protocol (MCP) server that provides web crawling capabilities for both Google Docs and general websites by wrapping existing Python-based crawlers.

## Overview

This MCP server acts as a bridge between MCP clients (like Claude Code) and Python web crawlers. Instead of reimplementing the crawling logic in TypeScript, it leverages proven Python implementations via subprocess execution.

## Features

- **Google Docs Crawling**: Recursively crawl Google Docs and linked documents
- **Website Crawling**: Crawl any website and extract clean content
- **Markdown Conversion**: Extract and convert content to clean markdown format  
- **MCP Integration**: Expose crawling functionality as MCP tools
- **Result Management**: Retrieve and access crawled content through the MCP interface
- **Smart Content Extraction**: Removes navigation, ads, and other non-content elements

## Available Tools

### `crawl_google_docs`
Crawl Google Docs and linked documents using the specialized Google Docs scraper.

**Parameters:**
- `url` (required): Google Docs URL to start crawling from
- `max_depth` (optional): Maximum crawl depth (default: 3)
- `output_dir` (optional): Output directory for results (default: "output")
- `delay` (optional): Delay between requests in seconds (default: 1.0)

### `crawl_website`
Crawl any website and extract content using the general website scraper.

**Parameters:**
- `url` (required): Website URL to start crawling from
- `max_depth` (optional): Maximum crawl depth (default: 2)
- `max_pages` (optional): Maximum pages to crawl (default: 10)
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
Python Crawlers
├── Google Docs Scraper (google_docs_scraper.py)
└── Website Scraper (website_scraper.py)
    ↓
Web Content → Markdown Files
```

This approach maintains the existing, working Python crawler logic while providing a clean MCP interface for integration with modern AI tooling.

## Website Crawling Features

The website crawler includes several intelligent features:

- **Content Detection**: Automatically finds main content areas (`<main>`, `<article>`, or content divs)
- **Navigation Removal**: Strips out navigation, sidebars, advertisements, and social media widgets  
- **Link Extraction**: Only follows internal links from the same domain
- **Rate Limiting**: Configurable delays and page limits to be respectful
- **Clean Markdown**: Removes empty links and excessive whitespace