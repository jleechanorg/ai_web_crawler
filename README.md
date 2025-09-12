# Web Crawler MCP Server

A simple MCP (Model Context Protocol) server for web crawling and content extraction. Converts web pages to clean markdown format.

## Features

- **Web Page Crawling**: Extract content from any web page
- **Markdown Conversion**: Clean HTML to markdown conversion
- **MCP Integration**: Works with any MCP-compatible client
- **Simple & Fast**: Lightweight implementation focused on core functionality

## Installation

```bash
# Install dependencies
npm install

# Build the project
npm run build
```

## Usage

### As MCP Server

Start the server:
```bash
npm start
```

The server provides one MCP tool:

#### `crawl_url`
Extract content from a web page and convert to markdown.

**Parameters:**
- `url` (string, required): The URL to crawl

**Example:**
```json
{
  "name": "crawl_url",
  "arguments": {
    "url": "https://example.com/article"
  }
}
```

**Response:**
```json
{
  "success": true,
  "url": "https://example.com/article",
  "title": "Article Title",
  "content": "# Article Title\n\nArticle content in markdown format..."
}
```

### As Standalone Module

```typescript
import { WebCrawler } from './crawler.js';

const crawler = new WebCrawler();
const result = await crawler.crawl('https://example.com');

if (result.success) {
  console.log('Title:', result.title);
  console.log('Content:', result.content);
} else {
  console.error('Error:', result.error);
}
```

## Configuration

The crawler includes:
- **30 second timeout** for requests
- **User-Agent** header to avoid blocking
- **Error handling** for invalid URLs and network issues
- **Content cleaning** removes scripts, styles, navigation, and footer elements

## Development

```bash
# Watch mode for development
npm run dev

# Build for production  
npm run build
```

## License

MIT