#!/usr/bin/env node

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
  CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import express from 'express';
import cors from 'cors';
import { logger } from './utils/logger.js';
import { config } from './config/index.js';
import { WebCrawlerTool } from './tools/webcrawler.js';

// Initialize Express app for HTTP endpoints (health checks, etc.)
const app = express();
app.use(cors({ origin: config.server.corsOrigins }));
app.use(express.json());

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    service: config.mcp.name,
    version: config.mcp.version,
    timestamp: new Date().toISOString()
  });
});

// Initialize MCP server
const server = new Server(
  {
    name: config.mcp.name,
    version: config.mcp.version,
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// Initialize web crawler tool
const webCrawlerTool = new WebCrawlerTool();

// Define available tools
const TOOLS: Tool[] = [
  {
    name: 'webcrawl_single',
    description: 'Extract content from a single webpage and convert to markdown',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'URL to crawl and convert to markdown'
        },
        timeout: {
          type: 'number',
          description: 'Request timeout in seconds (default: 30)',
          default: 30
        },
        headers: {
          type: 'object',
          description: 'Custom HTTP headers',
          additionalProperties: { type: 'string' }
        },
        format: {
          type: 'string',
          enum: ['markdown', 'raw'],
          description: 'Output format (default: markdown)',
          default: 'markdown'
        },
        use_google_api: {
          type: 'boolean',
          description: 'Use Google Docs API for enhanced extraction (requires credentials)',
          default: false
        },
        download_images: {
          type: 'boolean',
          description: 'Download and process images from Google Docs',
          default: false
        },
        google_service_account: {
          type: 'string',
          description: 'Path to Google service account key file'
        },
        google_oauth_client_id: {
          type: 'string',
          description: 'Google OAuth 2.0 client ID'
        },
        google_oauth_client_secret: {
          type: 'string',
          description: 'Google OAuth 2.0 client secret'
        },
        google_oauth_refresh_token: {
          type: 'string',
          description: 'Google OAuth 2.0 refresh token'
        }
      },
      required: ['url']
    }
  },
  {
    name: 'webcrawl_recursive',
    description: 'Recursively crawl website starting from URL, following internal links',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Starting URL for recursive crawl'
        },
        max_depth: {
          type: 'number',
          description: 'Maximum crawl depth (default: 3, max: 10)',
          default: 3,
          maximum: 10
        },
        max_pages: {
          type: 'number',
          description: 'Maximum pages to crawl (default: 50, max: 500)',
          default: 50,
          maximum: 500
        },
        delay: {
          type: 'number',
          description: 'Delay between requests in seconds (default: 1)',
          default: 1
        },
        domain_only: {
          type: 'boolean',
          description: 'Only crawl same domain (default: true)',
          default: true
        },
        include_patterns: {
          type: 'array',
          items: { type: 'string' },
          description: 'URL patterns to include (regex)'
        },
        exclude_patterns: {
          type: 'array',
          items: { type: 'string' },
          description: 'URL patterns to exclude (regex)'
        },
        output_format: {
          type: 'string',
          enum: ['individual', 'combined', 'both'],
          description: 'Output organization (default: combined)',
          default: 'combined'
        }
      },
      required: ['url']
    }
  }
];

// Handle tool listing
server.setRequestHandler(ListToolsRequestSchema, async () => {
  logger.info('Received tools list request');
  return {
    tools: TOOLS,
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  
  logger.info(`Executing tool: ${name}`, { args });

  try {
    switch (name) {
      case 'webcrawl_single':
        return await webCrawlerTool.crawlSingle(args as any);
      
      case 'webcrawl_recursive':
        return await webCrawlerTool.crawlRecursive(args as any);
      
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    logger.error(`Tool execution failed: ${name}`, {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      args
    });
    
    return {
      content: [{
        type: 'text',
        text: `Error executing ${name}: ${error instanceof Error ? error.message : String(error)}`
      }],
      isError: true
    };
  }
});

// Start the server
async function main() {
  try {
    // Start HTTP server for health checks
    app.listen(config.server.port, config.server.host, () => {
      logger.info(`HTTP server listening on ${config.server.host}:${config.server.port}`);
    });

    // Start MCP server on stdio
    const transport = new StdioServerTransport();
    await server.connect(transport);
    
    logger.info('Universal WebCrawler MCP Server started successfully', {
      name: config.mcp.name,
      version: config.mcp.version,
      environment: config.server.environment
    });

  } catch (error) {
    logger.error('Failed to start server', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    });
    process.exit(1);
  }
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
  logger.info('Received SIGINT, shutting down gracefully');
  await server.close();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Received SIGTERM, shutting down gracefully');
  await server.close();
  process.exit(0);
});

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { error: error.message, stack: error.stack });
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { reason });
  process.exit(1);
});

if (require.main === module) {
  main().catch((error) => {
    logger.error('Failed to start application', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined
    });
    process.exit(1);
  });
}