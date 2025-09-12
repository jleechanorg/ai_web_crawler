import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool
} from '@modelcontextprotocol/sdk/types.js';
import { WebCrawler } from './crawler.js';

const server = new Server(
  {
    name: 'web-crawler',
    version: '1.0.0'
  },
  {
    capabilities: {
      tools: {}
    }
  }
);

const crawler = new WebCrawler();

const tools: Tool[] = [
  {
    name: 'crawl_url',
    description: 'Crawl a web page and extract its content as markdown',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'The URL to crawl'
        }
      },
      required: ['url']
    }
  }
];

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'crawl_url') {
    const { url } = args as { url: string };
    const result = await crawler.crawl(url);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(result, null, 2)
        }
      ]
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

export async function startServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export { server };