import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool
} from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { validateUrlStrict, validateFilePath } from './validation/security.js';

const DEFAULT_OUTPUT_DIR = '/tmp/web-crawler';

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

const tools: Tool[] = [
  {
    name: 'crawl_google_docs',
    description: 'Crawl Google Docs and extract content as markdown using the existing Python crawler with enhanced authentication and processing',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'The Google Docs URL to crawl'
        },
        max_depth: {
          type: 'number',
          description: 'Maximum crawl depth (default: 3)',
          default: 3
        },
        output_dir: {
          type: 'string',
          description: `Output directory for markdown files (default: ${DEFAULT_OUTPUT_DIR})`,
          default: DEFAULT_OUTPUT_DIR
        },
        delay: {
          type: 'number',
          description: 'Delay between requests in seconds (default: 1.0)',
          default: 1.0
        },
        auth_mode: {
          type: 'string',
          description: 'Authentication mode: html_export (default), api_adc, or api_oauth',
          default: 'html_export',
          enum: ['html_export', 'api_adc', 'api_oauth']
        },
        credentials_path: {
          type: 'string',
          description: 'Path to OAuth credentials file (required for api_oauth mode)'
        },
        download_images: {
          type: 'boolean',
          description: 'Download images locally instead of using Google URIs (default: false)',
          default: false
        },
        fix_links: {
          type: 'boolean',
          description: 'Fix Google Docs specific link issues (default: true)',
          default: true
        }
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
        url: {
          type: 'string',
          description: 'The website URL to crawl'
        },
        max_depth: {
          type: 'number',
          description: 'Maximum crawl depth (default: 2)',
          default: 2
        },
        max_pages: {
          type: 'number',
          description: 'Maximum pages to crawl (default: 10)',
          default: 10
        },
        output_dir: {
          type: 'string',
          description: `Output directory for markdown files (default: ${DEFAULT_OUTPUT_DIR})`,
          default: DEFAULT_OUTPUT_DIR
        },
        delay: {
          type: 'number',
          description: 'Delay between requests in seconds (default: 1.0)',
          default: 1.0
        }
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
        output_dir: {
          type: 'string',
          description: `Output directory to read results from (default: ${DEFAULT_OUTPUT_DIR})`,
          default: DEFAULT_OUTPUT_DIR
        },
        include_combined: {
          type: 'boolean',
          description: 'Include the combined markdown file content (default: true)',
          default: true
        }
      }
    }
  }
];

interface CrawlResult {
  success: boolean;
  message: string;
  files_created?: string[];
  combined_content?: string;
  error?: string;
}

async function runPythonCrawler(url: string, maxDepth: number = 3, outputDir: string = DEFAULT_OUTPUT_DIR, delay: number = 1.0, maxPages?: number, authMode: string = 'html_export', credentialsPath?: string, downloadImages: boolean = false, fixLinks: boolean = true): Promise<CrawlResult> {
  return new Promise((resolve) => {
    const args = [
      'crawler.py',
      url,
      '--max-depth', maxDepth.toString(),
      '--output-dir', outputDir,
      '--delay', delay.toString(),
      '--auth-mode', authMode,
      '--verbose'
    ];
    
    // Add optional authentication parameters
    if (credentialsPath) {
      args.push('--credentials-path', credentialsPath);
    }
    
    // Add enhancement flags
    if (downloadImages) {
      args.push('--download-images');
    }
    
    if (!fixLinks) {
      args.push('--no-fix-links');
    }
    
    // Add max-pages for website crawling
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

async function getCrawlResults(outputDir: string = DEFAULT_OUTPUT_DIR, includeCombined: boolean = true): Promise<CrawlResult> {
  try {
    // Validate and resolve output directory path securely
    const resolvedDir = path.resolve(outputDir);
    const allowedBase = path.resolve('/tmp');
    
    if (!resolvedDir.startsWith(allowedBase)) {
      return {
        success: false,
        message: `Access denied for '${outputDir}'`,
        error: 'Path outside allowed base directory'
      };
    }

    // Check if output directory exists
    try {
      await fs.access(resolvedDir);
    } catch {
      return {
        success: false,
        message: `Output directory '${outputDir}' does not exist`,
        error: 'Directory not found'
      };
    }

    // List all markdown files in output directory
    const files = await fs.readdir(resolvedDir);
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
      const combinedPath = path.join(resolvedDir, 'combined_crawl.md');
      try {
        combinedContent = await fs.readFile(combinedPath, 'utf-8');
      } catch {
        // If combined file doesn't exist, create a simple combined version
        combinedContent = 'Combined file not found. Individual files available:\n\n';
        for (const file of markdownFiles) {
          if (file !== 'combined_crawl.md') {
            const filePath = path.join(resolvedDir, file);
            const content = await fs.readFile(filePath, 'utf-8');
            combinedContent += `## ${file}\n\n${content}\n\n---\n\n`;
          }
        }
      }
    }

    return {
      success: true,
      message: `Found ${markdownFiles.length} markdown files in '${outputDir}'`,
      files_created: markdownFiles.map(file => path.join(resolvedDir, file)),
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

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === 'crawl_google_docs') {
      // Validate arguments
      if (!args || typeof args !== 'object') {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid arguments',
              error: 'Arguments must be an object'
            }, null, 2)
          }]
        };
      }

      const { 
        url, 
        max_depth = 3, 
        output_dir = DEFAULT_OUTPUT_DIR, 
        delay = 1.0,
        auth_mode = 'html_export',
        credentials_path,
        download_images = false,
        fix_links = true
      } = args as {
        url: string;
        max_depth?: number;
        output_dir?: string;
        delay?: number;
        auth_mode?: string;
        credentials_path?: string;
        download_images?: boolean;
        fix_links?: boolean;
      };

      // Validate URL argument
      if (typeof url !== 'string' || !url.trim()) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid URL',
              error: 'URL must be a non-empty string'
            }, null, 2)
          }]
        };
      }

      // Validate Google Docs URL format
      if (!url.includes('docs.google.com/document')) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid URL',
              error: 'URL must be a Google Docs document'
            }, null, 2)
          }]
        };
      }

      // Security validation
      const urlValidation = await validateUrlStrict(url);
      if (!urlValidation.isValid) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Security validation failed',
              error: urlValidation.reason
            }, null, 2)
          }]
        };
      }

      // Validate output directory
      if (output_dir) {
        const pathValidation = validateFilePath(output_dir, '/tmp');
        if (!pathValidation.isValid) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                success: false,
                message: 'Invalid output directory',
                error: pathValidation.reason
              }, null, 2)
            }]
          };
        }
      }

      // Validate credentials path if provided
      if (auth_mode === 'api_oauth' && !credentials_path) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'OAuth credentials path required',
              error: 'credentials_path parameter required when using api_oauth auth_mode'
            }, null, 2)
          }]
        };
      }
      
      if (credentials_path) {
        const pathValidation = validateFilePath(credentials_path, '/');
        if (!pathValidation.isValid) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                success: false,
                message: 'Invalid credentials path',
                error: pathValidation.reason
              }, null, 2)
            }]
          };
        }
      }

      const result = await runPythonCrawler(url, max_depth, output_dir, delay, undefined, auth_mode, credentials_path, download_images, fix_links);
      
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(result, null, 2)
        }]
      };
    }

    if (name === 'crawl_website') {
      // Validate arguments
      if (!args || typeof args !== 'object') {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid arguments',
              error: 'Arguments must be an object'
            }, null, 2)
          }]
        };
      }

      const { url, max_depth = 2, max_pages = 10, output_dir = DEFAULT_OUTPUT_DIR, delay = 1.0 } = args as {
        url: string;
        max_depth?: number;
        max_pages?: number;
        output_dir?: string;
        delay?: number;
      };

      // Validate URL argument
      if (typeof url !== 'string' || !url.trim()) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid URL',
              error: 'URL must be a non-empty string'
            }, null, 2)
          }]
        };
      }

      // Security validation
      const urlValidation = await validateUrlStrict(url);
      if (!urlValidation.isValid) {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Security validation failed',
              error: urlValidation.reason
            }, null, 2)
          }]
        };
      }

      // Validate output directory
      if (output_dir) {
        const pathValidation = validateFilePath(output_dir, '/tmp');
        if (!pathValidation.isValid) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                success: false,
                message: 'Invalid output directory',
                error: pathValidation.reason
              }, null, 2)
            }]
          };
        }
      }

      const result = await runPythonCrawler(url, max_depth, output_dir, delay, max_pages);
      
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(result, null, 2)
        }]
      };
    }

    if (name === 'get_crawl_results') {
      // Validate arguments if provided
      if (args && typeof args !== 'object') {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              success: false,
              message: 'Invalid arguments',
              error: 'Arguments must be an object'
            }, null, 2)
          }]
        };
      }

      const { output_dir = DEFAULT_OUTPUT_DIR, include_combined = true } = (args || {}) as {
        output_dir?: string;
        include_combined?: boolean;
      };

      // Validate output directory path
      if (output_dir) {
        const pathValidation = validateFilePath(output_dir, '/tmp');
        if (!pathValidation.isValid) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                success: false,
                message: 'Invalid output directory',
                error: pathValidation.reason
              }, null, 2)
            }]
          };
        }
      }

      const result = await getCrawlResults(output_dir, include_combined);
      
      return {
        content: [{
          type: 'text',
          text: JSON.stringify(result, null, 2)
        }]
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (error) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          success: false,
          message: 'Tool execution failed',
          error: error instanceof Error ? error.message : 'Unknown error'
        }, null, 2)
      }]
    };
  }
});

export async function startServer() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export { server };