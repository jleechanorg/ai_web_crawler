import axios, { AxiosResponse } from 'axios';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import pdf from 'pdf-parse';
import { logger } from '../utils/logger.js';
import { config } from '../config/index.js';
import { CrawlResult } from '../tools/webcrawler.js';

// Export CrawlResult for use by enhanced extractor
export type { CrawlResult };
import { EnhancedGoogleDocsExtractor, GoogleDocsOptions } from './googleDocsEnhanced.js';

export interface ExtractOptions {
  timeout?: number;
  headers?: Record<string, string>;
  format?: 'markdown' | 'raw';
  // Enhanced Google Docs options
  useGoogleAPI?: boolean;
  downloadImages?: boolean;
  serviceAccountKey?: string;
  oauthCredentials?: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  };
}

export class ContentExtractor {
  private turndownService: TurndownService;
  private enhancedGoogleDocsExtractor: EnhancedGoogleDocsExtractor;

  constructor() {
    this.turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
    });

    // Configure turndown rules for better markdown output
    this.turndownService.addRule('removeEmpty', {
      filter: ['script', 'style', 'meta', 'link', 'noscript'],
      replacement: () => ''
    });

    this.turndownService.addRule('cleanLinks', {
      filter: 'a',
      replacement: (content, node) => {
        const href = (node as any).getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) {
          return content;
        }
        return `[${content}](${href})`;
      }
    });

    // Initialize enhanced Google Docs extractor
    this.enhancedGoogleDocsExtractor = new EnhancedGoogleDocsExtractor();
  }

  async extract(url: string, options: ExtractOptions = {}): Promise<CrawlResult> {
    const startTime = Date.now();
    
    try {
      logger.debug('Extracting content from URL', { url });

      // Determine content type and extraction method
      if (this.isGoogleDocsUrl(url)) {
        // Use enhanced Google Docs extraction if API credentials provided
        if (options.useGoogleAPI || options.serviceAccountKey || options.oauthCredentials) {
          logger.info('Using enhanced Google Docs API extraction', { url });
          return await this.enhancedGoogleDocsExtractor.extract(url, options as GoogleDocsOptions);
        } else {
          logger.info('Using fallback HTML export extraction', { url });
          return await this.extractGoogleDocs(url, options, startTime);
        }
      } else if (url.toLowerCase().endsWith('.pdf')) {
        return await this.extractPDF(url, options, startTime);
      } else {
        return await this.extractHTML(url, options, startTime);
      }

    } catch (error) {
      const extractTime = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error('Content extraction failed', {
        url,
        error: errorMessage,
        extractTime
      });

      return {
        success: false,
        url,
        content: '',
        metadata: {
          contentType: 'error',
          wordCount: 0,
          crawlTime: extractTime
        },
        error: errorMessage
      };
    }
  }

  private async extractHTML(url: string, options: ExtractOptions, startTime: number): Promise<CrawlResult> {
    const response = await this.fetchContent(url, options);
    const $ = cheerio.load(response.data);
    
    // Remove unwanted elements
    $('script, style, nav, header, footer, aside, .advertisement, .ad, .sidebar').remove();
    
    // Extract title
    const title = $('title').text().trim() || 
                 $('h1').first().text().trim() || 
                 'Untitled';
    
    // Extract main content
    let content = '';
    const mainSelectors = [
      'main',
      'article', 
      '.content',
      '.main-content',
      '.post-content',
      '.entry-content',
      '#content',
      '.container'
    ];
    
    let mainContent = $('body');
    for (const selector of mainSelectors) {
      const element = $(selector);
      if (element.length > 0 && element.text().trim().length > content.length) {
        mainContent = element as any;
        break;
      }
    }

    if (options.format === 'raw') {
      content = mainContent.text();
    } else {
      // Convert to markdown
      content = this.turndownService.turndown(mainContent.html() || '');
    }

    const extractTime = Date.now() - startTime;
    const wordCount = content.split(/\s+/).filter(word => word.length > 0).length;

    // Extract links for potential recursive crawling
    const links = $('a[href]').map((_, el) => $(el).attr('href')).get()
      .filter((href): href is string => Boolean(href))
      .map(href => new URL(href, url).toString())
      .filter(href => href.startsWith('http'));

    return {
      success: true,
      url,
      title,
      content: content.trim(),
      metadata: {
        contentType: 'text/html',
        wordCount,
        crawlTime: extractTime,
        links
      }
    };
  }

  private async extractGoogleDocs(url: string, options: ExtractOptions, startTime: number): Promise<CrawlResult> {
    // Convert Google Docs URL to export format
    const exportUrl = this.convertGoogleDocsUrl(url);
    
    logger.debug('Extracting Google Docs content', { originalUrl: url, exportUrl });
    
    const response = await this.fetchContent(exportUrl, options);
    const $ = cheerio.load(response.data);
    
    // Remove scripts and styles
    $('script, style').remove();
    
    // Extract title from document
    const title = $('title').text().trim() || 'Google Doc';
    
    let content = '';
    if (options.format === 'raw') {
      content = $.text();
    } else {
      // Convert to markdown
      content = this.turndownService.turndown(response.data);
    }

    const extractTime = Date.now() - startTime;
    const wordCount = content.split(/\s+/).filter(word => word.length > 0).length;

    // Extract Google Docs links
    const links = $('a[href]').map((_, el) => $(el).attr('href')).get()
      .filter((href): href is string => Boolean(href))
      .filter(href => href.includes('docs.google.com/document'))
      .map(href => {
        // Clean up Google redirect URLs
        if (href.startsWith('https://www.google.com/url?q=')) {
          const match = href.match(/q=([^&]+)/);
          if (match) {
            return decodeURIComponent(match[1]);
          }
        }
        return href;
      });

    return {
      success: true,
      url,
      title,
      content: content.trim(),
      metadata: {
        contentType: 'application/vnd.google-apps.document',
        wordCount,
        crawlTime: extractTime,
        links
      }
    };
  }

  private async extractPDF(url: string, options: ExtractOptions, startTime: number): Promise<CrawlResult> {
    const response = await this.fetchContent(url, { 
      ...options, 
      responseType: 'arraybuffer' 
    });
    
    const pdfData = await pdf(response.data);
    
    const title = `PDF Document`;
    let content = pdfData.text;
    
    if (options.format !== 'raw') {
      // Basic formatting for PDF text
      content = content
        .replace(/\n{3,}/g, '\n\n') // Normalize multiple newlines
        .replace(/^(.+)$/gm, (line: string) => {
          // Try to detect headings (all caps, short lines)
          if (line.length < 80 && line === line.toUpperCase() && line.trim().length > 0) {
            return `## ${line}`;
          }
          return line;
        });
    }

    const extractTime = Date.now() - startTime;
    const wordCount = content.split(/\s+/).filter((word: string) => word.length > 0).length;

    return {
      success: true,
      url,
      title,
      content: content.trim(),
      metadata: {
        contentType: 'application/pdf',
        wordCount,
        crawlTime: extractTime
      }
    };
  }

  private async fetchContent(url: string, options: ExtractOptions & { responseType?: string } = {}): Promise<AxiosResponse> {
    const headers = {
      'User-Agent': config.crawler.userAgent,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
      'Accept-Encoding': 'gzip, deflate',
      'Connection': 'keep-alive',
      'Upgrade-Insecure-Requests': '1',
      ...options.headers
    };

    return await axios.get(url, {
      headers,
      timeout: options.timeout || config.crawler.requestTimeout,
      maxRedirects: 5,
      responseType: options.responseType as any,
      validateStatus: (status) => status >= 200 && status < 400
    });
  }

  private isGoogleDocsUrl(url: string): boolean {
    return url.includes('docs.google.com/document');
  }

  private convertGoogleDocsUrl(url: string): string {
    // Extract document ID from various Google Docs URL formats
    const docIdPattern = /\/document\/d\/([a-zA-Z0-9-_]+)/;
    const match = url.match(docIdPattern);
    
    if (match) {
      const docId = match[1];
      return `https://docs.google.com/document/d/${docId}/export?format=html`;
    }
    
    return url; // Return as-is if we can't parse it
  }
}