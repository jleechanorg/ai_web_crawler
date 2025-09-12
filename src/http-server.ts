#!/usr/bin/env node
/**
 * HTTP wrapper for the MCP server to make it deployable to Cloud Run
 */
import express from 'express';
import { spawn } from 'child_process';
import { server } from './server.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import crypto from 'crypto';
import { validateUrlStrict } from './validation/security.js';

const DEFAULT_OUTPUT_DIR = '/tmp/web-crawler';

const app = express();
const PORT = process.env.PORT || 8080;

// In-memory cache for crawled content (for fetch by ID)
const crawlCache = new Map<string, {
  id: string;
  title: string;
  text: string;
  url: string;
  metadata: any;
  timestamp: number;
}>();

// Cache TTL: 1 hour
const CACHE_TTL = 60 * 60 * 1000;

app.use(express.json());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    service: 'web-crawler-mcp', 
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

// Root endpoint with server info
app.get('/', (req, res) => {
  res.json({
    name: 'Web Crawler MCP Server',
    description: 'MCP server for Google Docs and website crawling with ChatGPT compatibility',
    version: '1.0.0',
    tools: [
      'crawl_google_docs',
      'crawl_website', 
      'get_crawl_results',
      'search',  // ChatGPT compatible
      'fetch'    // ChatGPT compatible
    ],
    endpoints: {
      health: '/health',
      mcp: '/mcp (POST - JSON-RPC 2.0)',
      info: '/ (this endpoint)'
    },
    chatgpt_compatible: true,
    required_tools: ['search', 'fetch']
  });
});

// MCP endpoint for JSON-RPC requests
app.post('/mcp', async (req, res) => {
  try {
    const { method, params, id, jsonrpc } = req.body;
    
    if (!method) {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Invalid request - missing method' },
        id: id || null
      });
    }

    // Handle MCP protocol methods
    if (method === 'initialize') {
      return res.json({
        jsonrpc: '2.0',
        result: {
          protocolVersion: '2024-11-05',
          capabilities: {
            tools: {}
          },
          serverInfo: {
            name: 'web-crawler-mcp',
            version: '1.0.0'
          }
        },
        id
      });
    }

    if (method === 'initialized') {
      return res.json({
        jsonrpc: '2.0',
        result: {},
        id
      });
    }

    if (method === 'notifications/initialized') {
      return res.json({
        jsonrpc: '2.0',
        result: {},
        id
      });
    }

    // Handle MCP requests
    if (method === 'tools/list') {
      const tools = [
        {
          name: 'crawl_google_docs',
          description: 'Crawl Google Docs and extract content as markdown using the existing Python crawler',
          inputSchema: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'The Google Docs URL to crawl' },
              max_depth: { type: 'number', description: 'Maximum crawl depth (default: 3)', default: 3 },
              output_dir: { type: 'string', description: `Output directory for markdown files (default: ${DEFAULT_OUTPUT_DIR})`, default: DEFAULT_OUTPUT_DIR },
              delay: { type: 'number', description: 'Delay between requests in seconds (default: 1.0)', default: 1.0 }
            },
            required: ['url']
          }
        },
        {
          name: 'crawl_website',
          description: 'Crawl any website and extract content as markdown using the Python website scraper',
          inputSchema: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'The website URL to crawl' },
              max_depth: { type: 'number', description: 'Maximum crawl depth (default: 2)', default: 2 },
              max_pages: { type: 'number', description: 'Maximum pages to crawl (default: 10)', default: 10 },
              output_dir: { type: 'string', description: `Output directory for markdown files (default: ${DEFAULT_OUTPUT_DIR})`, default: DEFAULT_OUTPUT_DIR },
              delay: { type: 'number', description: 'Delay between requests in seconds (default: 1.0)', default: 1.0 }
            },
            required: ['url']
          }
        },
        {
          name: 'get_crawl_results',
          description: 'Get the results from the last crawl operation',
          inputSchema: {
            type: 'object',
            properties: {
              output_dir: { type: 'string', description: `Output directory to read results from (default: ${DEFAULT_OUTPUT_DIR})`, default: DEFAULT_OUTPUT_DIR },
              include_combined: { type: 'boolean', description: 'Include the combined markdown file content (default: true)', default: true }
            }
          }
        },
        {
          name: 'search',
          description: 'Search for content by crawling websites based on query. Returns crawled results that can be fetched by ID.',
          inputSchema: {
            type: 'object',
            properties: {
              query: {
                type: 'string',
                description: 'Search query - can be a URL to crawl directly or keywords to search for'
              }
            },
            required: ['query']
          }
        },
        {
          name: 'fetch',
          description: 'Fetch full content for a previously crawled page by its unique ID.',
          inputSchema: {
            type: 'object',
            properties: {
              id: {
                type: 'string',
                description: 'Unique identifier for the crawled content to retrieve'
              }
            },
            required: ['id']
          }
        }
      ];

      return res.json({
        jsonrpc: '2.0',
        result: { tools },
        id
      });
    }

    if (method === 'tools/call') {
      const { name, arguments: args } = params;
      
      try {
        let result;
        
        if (name === 'crawl_google_docs') {
          const { url, max_depth = 3, output_dir = 'output', delay = 1.0 } = args;
          
          if (!url.includes('docs.google.com/document')) {
            result = {
              success: false,
              message: 'Invalid URL',
              error: 'URL must be a Google Docs document'
            };
          } else {
            result = await runPythonCrawler(url, max_depth, output_dir, delay);
          }
        } else if (name === 'crawl_website') {
          const { url, max_depth = 2, max_pages = 10, output_dir = 'output', delay = 1.0 } = args;
          
          try {
            new URL(url);
            result = await runPythonCrawler(url, max_depth, output_dir, delay, max_pages);
          } catch {
            result = {
              success: false,
              message: 'Invalid URL',
              error: 'URL must be a valid web address'
            };
          }
        } else if (name === 'get_crawl_results') {
          const { output_dir = 'output', include_combined = true } = args;
          result = await getCrawlResults(output_dir, include_combined);
        } else if (name === 'search') {
          const { query } = args;
          result = await handleSearch(query);
        } else if (name === 'fetch') {
          const { id } = args;
          result = await handleFetch(id);
        } else {
          throw new Error(`Unknown tool: ${name}`);
        }

        return res.json({
          jsonrpc: '2.0',
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify(result, null, 2)
            }]
          },
          id
        });

      } catch (error) {
        return res.json({
          jsonrpc: '2.0',
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                success: false,
                message: 'Tool execution failed',
                error: error instanceof Error ? error.message : 'Unknown error'
              }, null, 2)
            }]
          },
          id
        });
      }
    }

    // Unknown method
    return res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32601, message: `Method not found: ${method}` },
      id: id || null
    });

  } catch (error) {
    console.error('MCP request error:', error);
    return res.status(500).json({
      jsonrpc: '2.0',
      error: { code: -32603, message: 'Internal error' },
      id: req.body.id || null
    });
  }
});

// ChatGPT MCP handlers
async function handleSearch(query: string): Promise<any> {
  try {
    // Clean old cache entries
    const now = Date.now();
    for (const [key, value] of crawlCache.entries()) {
      if (now - value.timestamp > CACHE_TTL) {
        crawlCache.delete(key);
      }
    }

    // Try to interpret query as URL first
    let urlToCrawl: string;
    try {
      new URL(query);
      urlToCrawl = query;
    } catch {
      // If not a valid URL, treat as a search query
      // For now, we'll return a message suggesting direct URL usage
      return {
        results: [{
          id: 'search-help',
          title: 'Web Crawler Search Help',
          url: 'https://web-crawler-mcp-dev-elhm2qjlta-uc.a.run.app/'
        }]
      };
    }

    // Crawl the URL
    const crawlResult = await runPythonCrawler(urlToCrawl, 1, 'search_cache', 1.0, 1);
    
    if (!crawlResult.success) {
      return {
        results: [{
          id: 'error',
          title: 'Crawl Failed',
          url: urlToCrawl
        }]
      };
    }

    // Get the crawled content and cache it
    const searchResults = await getCrawlResults('search_cache', true);
    
    if (!searchResults.success || !searchResults.combined_content) {
      return {
        results: [{
          id: 'no-content',
          title: 'No Content Found',
          url: urlToCrawl
        }]
      };
    }

    // Generate unique ID for this crawl
    const contentId = crypto.createHash('md5').update(urlToCrawl + Date.now()).digest('hex');
    
    // Extract title from content (first line or URL as fallback)
    const lines = searchResults.combined_content.split('\n').filter((line: string) => line.trim());
    let title = urlToCrawl;
    for (const line of lines) {
      if (typeof line === 'string' && line.startsWith('# ') && line.length > 2) {
        title = line.substring(2).trim();
        break;
      }
    }

    // Cache the content
    crawlCache.set(contentId, {
      id: contentId,
      title: title,
      text: searchResults.combined_content,
      url: urlToCrawl,
      metadata: {
        source: 'web_crawler',
        crawl_timestamp: new Date().toISOString(),
        files_count: searchResults.files_created?.length || 0
      },
      timestamp: now
    });

    return {
      results: [{
        id: contentId,
        title: title,
        url: urlToCrawl
      }]
    };
  } catch (error) {
    return {
      results: [{
        id: 'error',
        title: 'Search Error',
        url: query
      }]
    };
  }
}

async function handleFetch(id: string): Promise<any> {
  try {
    // Clean old cache entries
    const now = Date.now();
    for (const [key, value] of crawlCache.entries()) {
      if (now - value.timestamp > CACHE_TTL) {
        crawlCache.delete(key);
      }
    }

    // Retrieve from cache
    const cached = crawlCache.get(id);
    if (!cached) {
      return {
        id: id,
        title: 'Content Not Found',
        text: 'The requested content is not available or has expired. Please search again.',
        url: '',
        metadata: { error: 'Content not found or expired' }
      };
    }

    return {
      id: cached.id,
      title: cached.title,
      text: cached.text,
      url: cached.url,
      metadata: cached.metadata
    };
  } catch (error) {
    return {
      id: id,
      title: 'Fetch Error',
      text: 'An error occurred while retrieving the content.',
      url: '',
      metadata: { error: error instanceof Error ? error.message : 'Unknown error' }
    };
  }
}

// Helper functions (duplicated from server.ts for HTTP mode)
async function runPythonCrawler(url: string, maxDepth: number = 3, outputDir: string = 'output', delay: number = 1.0, maxPages?: number): Promise<any> {
  return new Promise((resolve) => {
    const args = [
      'crawler.py',
      url,
      '--max-depth', maxDepth.toString(),
      '--output-dir', outputDir,
      '--delay', delay.toString(),
      '--verbose'
    ];
    
    if (maxPages !== undefined) {
      args.push('--max-pages', maxPages.toString());
    }

    const pythonPath = process.env.PYTHON_PATH || 'python3';
    const python = spawn(pythonPath, args, {
      env: {
        ...process.env,
        PATH: '/app/venv/bin:' + process.env.PATH,
        PYTHONPATH: '/app/venv/lib/python3.12/site-packages'
      }
    });
    let stdout = '';
    let stderr = '';

    python.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    python.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    python.on('close', (code) => {
      if (code === 0) {
        resolve({
          success: true,
          message: `Crawl completed successfully. Output saved to ${outputDir}/`,
          files_created: stdout.match(/Saved: (.+\.md)/g) || []
        });
      } else {
        resolve({
          success: false,
          message: 'Crawl failed',
          error: stderr || stdout
        });
      }
    });

    python.on('error', (error) => {
      resolve({
        success: false,
        message: 'Failed to start Python crawler',
        error: error.message
      });
    });
  });
}

async function getCrawlResults(outputDir: string = 'output', includeCombined: boolean = true): Promise<any> {
  try {
    const fs = await import('fs/promises');
    const path = await import('path');

    // Check if output directory exists
    try {
      await fs.access(outputDir);
    } catch {
      return {
        success: false,
        message: `Output directory '${outputDir}' does not exist`,
        error: 'Directory not found'
      };
    }

    // List all markdown files
    const files = await fs.readdir(outputDir);
    const markdownFiles = files.filter(file => file.endsWith('.md'));

    if (markdownFiles.length === 0) {
      return {
        success: false,
        message: `No markdown files found in '${outputDir}'`,
        error: 'No results found'
      };
    }

    let combinedContent = '';
    if (includeCombined) {
      const combinedPath = path.join(outputDir, 'combined_crawl.md');
      try {
        combinedContent = await fs.readFile(combinedPath, 'utf-8');
      } catch {
        combinedContent = 'Combined file not found. Individual files available:\n\n';
        for (const file of markdownFiles) {
          if (file !== 'combined_crawl.md') {
            const filePath = path.join(outputDir, file);
            const content = await fs.readFile(filePath, 'utf-8');
            combinedContent += `## ${file}\n\n${content}\n\n---\n\n`;
          }
        }
      }
    }

    return {
      success: true,
      message: `Found ${markdownFiles.length} markdown files in '${outputDir}'`,
      files_created: markdownFiles.map(file => path.join(outputDir, file)),
      combined_content: includeCombined ? combinedContent : undefined
    };
  } catch (error) {
    return {
      success: false,
      message: 'Failed to read crawl results',
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

// Start the HTTP server
app.listen(PORT, () => {
  console.log(`🚀 Web Crawler MCP Server listening on port ${PORT}`);
  console.log(`🔌 MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
});