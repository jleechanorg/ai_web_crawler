import { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { logger } from '../utils/logger.js';
import { config } from '../config/index.js';
import { ContentExtractor } from '../crawler/extractor.js';
import { URLValidator } from '../validation/security.js';
import { RecursiveCrawler } from '../crawler/recursive.js';

export interface CrawlSingleArgs {
  url: string;
  timeout?: number;
  headers?: Record<string, string>;
  format?: 'markdown' | 'raw';
  // Enhanced Google Docs options
  use_google_api?: boolean;
  download_images?: boolean;
  google_service_account?: string;
  google_oauth_client_id?: string;
  google_oauth_client_secret?: string;
  google_oauth_refresh_token?: string;
}

export interface CrawlRecursiveArgs {
  url: string;
  max_depth?: number;
  max_pages?: number;
  delay?: number;
  domain_only?: boolean;
  include_patterns?: string[];
  exclude_patterns?: string[];
  output_format?: 'individual' | 'combined' | 'both';
}

export interface CrawlResult {
  success: boolean;
  url: string;
  title?: string;
  content: string;
  metadata: {
    contentType: string;
    wordCount: number;
    crawlTime: number;
    links?: string[];
    googleDocs?: {
      documentId?: string;
      createdTime?: string;
      modifiedTime?: string;
      apiExtraction?: boolean;
    };
  };
  error?: string;
}

export class WebCrawlerTool {
  private contentExtractor: ContentExtractor;
  private urlValidator: URLValidator;
  private recursiveCrawler: RecursiveCrawler;

  constructor() {
    this.contentExtractor = new ContentExtractor();
    this.urlValidator = new URLValidator();
    this.recursiveCrawler = new RecursiveCrawler();
  }

  async crawlSingle(args: CrawlSingleArgs): Promise<CallToolResult> {
    const startTime = Date.now();
    
    try {
      logger.info('Starting single URL crawl', { url: args.url });
      
      // Validate URL
      const validationResult = await this.urlValidator.validate(args.url);
      if (!validationResult.isValid) {
        throw new Error(`Invalid URL: ${validationResult.reason}`);
      }

      // Prepare extraction options
      const extractOptions: any = {
        timeout: args.timeout ? args.timeout * 1000 : config.crawler.requestTimeout,
        headers: args.headers,
        format: args.format || 'markdown'
      };

      // Add Google Docs API options if provided
      if (args.use_google_api) {
        extractOptions.useGoogleAPI = true;
        extractOptions.downloadImages = args.download_images;
        
        if (args.google_service_account) {
          extractOptions.serviceAccountKey = args.google_service_account;
        }
        
        if (args.google_oauth_client_id && args.google_oauth_client_secret && args.google_oauth_refresh_token) {
          extractOptions.oauthCredentials = {
            clientId: args.google_oauth_client_id,
            clientSecret: args.google_oauth_client_secret,
            refreshToken: args.google_oauth_refresh_token
          };
        }
      }

      // Extract content
      const result = await this.contentExtractor.extract(args.url, extractOptions);

      const crawlTime = Date.now() - startTime;
      
      logger.info('Single crawl completed successfully', {
        url: args.url,
        wordCount: result.metadata.wordCount,
        crawlTime
      });

      return {
        content: [{
          type: 'text',
          text: this.formatSingleResult(result, crawlTime)
        }]
      };

    } catch (error) {
      const crawlTime = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error('Single crawl failed', {
        url: args.url,
        error: errorMessage,
        crawlTime
      });

      return {
        content: [{
          type: 'text',
          text: `❌ **Crawl Failed**\n\n**URL:** ${args.url}\n**Error:** ${errorMessage}\n**Duration:** ${crawlTime}ms`
        }],
        isError: true
      };
    }
  }

  async crawlRecursive(args: CrawlRecursiveArgs): Promise<CallToolResult> {
    const startTime = Date.now();
    
    try {
      logger.info('Starting recursive crawl', { 
        url: args.url,
        maxDepth: args.max_depth,
        maxPages: args.max_pages
      });

      // Validate starting URL
      const validationResult = await this.urlValidator.validate(args.url);
      if (!validationResult.isValid) {
        throw new Error(`Invalid starting URL: ${validationResult.reason}`);
      }

      // Perform recursive crawl
      const results = await this.recursiveCrawler.crawl({
        startUrl: args.url,
        maxDepth: Math.min(args.max_depth || 3, config.crawler.maxDepth),
        maxPages: Math.min(args.max_pages || 50, config.crawler.maxPages),
        delay: args.delay ? args.delay * 1000 : config.crawler.defaultDelay,
        domainOnly: args.domain_only !== false,
        includePatterns: args.include_patterns,
        excludePatterns: args.exclude_patterns
      });

      const crawlTime = Date.now() - startTime;
      
      logger.info('Recursive crawl completed successfully', {
        url: args.url,
        pagesFound: results.pages.length,
        successCount: results.pages.filter(p => p.success).length,
        crawlTime
      });

      return {
        content: [{
          type: 'text',
          text: this.formatRecursiveResult(results, args.output_format || 'combined', crawlTime)
        }]
      };

    } catch (error) {
      const crawlTime = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error('Recursive crawl failed', {
        url: args.url,
        error: errorMessage,
        crawlTime
      });

      return {
        content: [{
          type: 'text',
          text: `❌ **Recursive Crawl Failed**\n\n**URL:** ${args.url}\n**Error:** ${errorMessage}\n**Duration:** ${crawlTime}ms`
        }],
        isError: true
      };
    }
  }

  private formatSingleResult(result: CrawlResult, crawlTime: number): string {
    const { url, title, content, metadata } = result;
    
    return `# ${title || 'Web Page Content'}

**Source URL:** ${url}
**Content Type:** ${metadata.contentType}
**Word Count:** ${metadata.wordCount.toLocaleString()}
**Crawl Time:** ${crawlTime}ms

---

${content}`;
  }

  private formatRecursiveResult(
    results: { pages: CrawlResult[], summary: any }, 
    outputFormat: string, 
    crawlTime: number
  ): string {
    const successfulPages = results.pages.filter(p => p.success);
    const failedPages = results.pages.filter(p => !p.success);
    
    let output = `# Recursive Crawl Results

**Starting URL:** ${results.summary.startUrl}
**Pages Found:** ${results.pages.length}
**Successfully Crawled:** ${successfulPages.length}
**Failed:** ${failedPages.length}
**Total Words:** ${successfulPages.reduce((sum, p) => sum + (p.metadata.wordCount || 0), 0).toLocaleString()}
**Total Crawl Time:** ${(crawlTime / 1000).toFixed(1)}s

---

`;

    if (outputFormat === 'combined' || outputFormat === 'both') {
      output += `## Combined Content\n\n`;
      
      successfulPages.forEach((page, index) => {
        output += `### ${index + 1}. ${page.title || 'Untitled'}\n`;
        output += `**Source:** ${page.url}\n\n`;
        output += `${page.content}\n\n---\n\n`;
      });
    }

    if (outputFormat === 'individual' || outputFormat === 'both') {
      output += `## Individual Pages\n\n`;
      
      successfulPages.forEach((page, index) => {
        output += `### Page ${index + 1}: ${page.title || 'Untitled'}\n`;
        output += `**URL:** ${page.url}\n`;
        output += `**Words:** ${page.metadata.wordCount.toLocaleString()}\n\n`;
        output += `\`\`\`markdown\n${page.content.substring(0, 500)}${page.content.length > 500 ? '...' : ''}\n\`\`\`\n\n`;
      });
    }

    if (failedPages.length > 0) {
      output += `## Failed Pages\n\n`;
      failedPages.forEach((page) => {
        output += `- **${page.url}**: ${page.error}\n`;
      });
      output += '\n';
    }

    return output;
  }
}