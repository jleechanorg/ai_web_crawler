# Universal Web Crawler MCP Server

A comprehensive MCP (Model Context Protocol) server that converts any webpage to markdown. Supports Google Docs, PDFs, and standard web pages with recursive crawling capabilities.

## Features

- **Single URL Crawling**: Convert any webpage to clean markdown
- **Recursive Crawling**: Follow internal links to crawl entire documentation sites
- **Multiple Content Types**: Google Docs, PDFs, HTML pages
- **Security First**: SSRF protection and URL validation
- **Rate Limiting**: Respectful crawling with configurable delays
- **Real-time Progress**: Streaming progress updates for long crawls
- **Flexible Output**: Combined or individual markdown files

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Build the Project
```bash
npm run build
```

### 3. Configure Environment (Optional)
```bash
cp .env.example .env
# Edit .env with your preferences
```

### 4. Start the MCP Server
```bash
npm run dev
```

## MCP Tools

### `webcrawl_single`
Extract content from a single webpage and convert to markdown.

**Parameters:**
- `url` (required): URL to crawl
- `timeout`: Request timeout in seconds (default: 30)
- `headers`: Custom HTTP headers
- `format`: Output format - 'markdown' or 'raw' (default: markdown)

**Example:**
```json
{
  "url": "https://docs.example.com/getting-started",
  "timeout": 45,
  "format": "markdown"
}
```

### `webcrawl_recursive` 
Recursively crawl website starting from URL, following internal links.

**Parameters:**
- `url` (required): Starting URL for recursive crawl
- `max_depth`: Maximum crawl depth (default: 3, max: 10)
- `max_pages`: Maximum pages to crawl (default: 50, max: 500)
- `delay`: Delay between requests in seconds (default: 1)
- `domain_only`: Only crawl same domain (default: true)
- `include_patterns`: URL patterns to include (regex)
- `exclude_patterns`: URL patterns to exclude (regex)
- `output_format`: 'individual', 'combined', or 'both' (default: combined)

**Example:**
```json
{
  "url": "https://docs.example.com",
  "max_depth": 3,
  "max_pages": 100,
  "delay": 1,
  "domain_only": true,
  "output_format": "combined"
}
```

## Claude Desktop Integration

Add to your Claude Desktop configuration:

```json
{
  "mcpServers": {
    "webcrawler": {
      "command": "node",
      "args": ["/path/to/universal-webcrawler-mcp/dist/server.js"]
    }
  }
}
```

## Remote Deployment

Deploy to Google Cloud Run for remote access:

```bash
# Build for production
npm run build

# Deploy to Google Cloud Run
gcloud run deploy webcrawler-mcp --source . --platform managed
```

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Server port | 3001 |
| `NODE_ENV` | Environment | development |
| `CRAWLER_TIMEOUT` | Request timeout (ms) | 30000 |
| `CRAWLER_MAX_DEPTH` | Max crawl depth | 10 |
| `CRAWLER_MAX_PAGES` | Max pages per crawl | 500 |
| `CRAWLER_DELAY` | Delay between requests (ms) | 1000 |
| `REDIS_URL` | Redis connection (optional) | - |
| `FIREBASE_PROJECT_ID` | Firebase project (remote) | - |

## Development

```bash
# Development mode with hot reload
npm run dev

# Type checking
npm run type-check

# Linting
npm run lint

# Tests
npm test
```

## Architecture

- **MCP Server**: Standard MCP protocol implementation
- **Content Extraction**: Cheerio for HTML, pdf-parse for PDFs, Google Docs API
- **Security**: URL validation and SSRF prevention
- **Performance**: Streaming responses and optional Redis caching
- **Scalability**: Stateless design for horizontal scaling

## License

MIT