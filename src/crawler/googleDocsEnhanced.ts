import { google } from 'googleapis';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import axios from 'axios';
import { logger } from '../utils/logger.js';
import { config } from '../config/index.js';
import { CrawlResult, ExtractOptions } from './extractor.js';

export interface GoogleDocsOptions extends ExtractOptions {
  useGoogleAPI?: boolean;
  downloadImages?: boolean;
  serviceAccountKey?: string;
  oauthCredentials?: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  };
}

/**
 * Enhanced Google Docs extractor with Google API integration
 * Inspired by gdocs-md-cli for better content fidelity
 */
export class EnhancedGoogleDocsExtractor {
  private turndownService: TurndownService;
  private docsClient?: any;
  private driveClient?: any;

  constructor() {
    this.turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
    });

    this.configureTurndownRules();
  }

  private configureTurndownRules(): void {
    // Enhanced rules for Google Docs specific elements
    this.turndownService.addRule('googleDocsHeaders', {
      filter: (node, options) => {
        return node.nodeName.match(/^H[1-6]$/) && 
               (node as any).id && 
               (node as any).id.startsWith('h.');
      },
      replacement: (content, node) => {
        const level = parseInt((node as any).nodeName.charAt(1));
        const id = (node as any).id;
        const anchor = this.normalizeAnchorLink(id);
        
        return `\n${'#'.repeat(level)} ${content} {#${anchor}}\n\n`;
      }
    });

    this.turndownService.addRule('googleDocsImages', {
      filter: 'img',
      replacement: (content, node) => {
        const src = (node as any).getAttribute('src') || '';
        const alt = (node as any).getAttribute('alt') || '';
        const title = (node as any).getAttribute('title') || '';
        
        // Handle Google Docs image URLs
        if (src.includes('docs.google.com') || src.includes('googleusercontent.com')) {
          return `![${alt}](${src}${title ? ` "${title}"` : ''})`;
        }
        
        return `![${alt}](${src}${title ? ` "${title}"` : ''})`;
      }
    });

    this.turndownService.addRule('googleDocsLinks', {
      filter: 'a',
      replacement: (content, node) => {
        const href = (node as any).getAttribute('href') || '';
        
        // Handle Google Docs internal links
        if (href.startsWith('#')) {
          const anchor = this.normalizeAnchorLink(href.substring(1));
          return `[${content}](#${anchor})`;
        }
        
        // Handle Google redirect URLs
        if (href.startsWith('https://www.google.com/url?q=')) {
          const match = href.match(/q=([^&]+)/);
          if (match) {
            const realUrl = decodeURIComponent(match[1]);
            return `[${content}](${realUrl})`;
          }
        }
        
        return href ? `[${content}](${href})` : content;
      }
    });

    this.turndownService.addRule('googleDocsTables', {
      filter: 'table',
      replacement: (content, node) => {
        // Enhanced table processing for Google Docs
        const $ = cheerio.load(`<div>${node.outerHTML}</div>`);
        const table = $('table');
        
        let markdown = '\n';
        const rows = table.find('tr');
        
        rows.each((rowIndex, row) => {
          const cells = $(row).find('td, th');
          const cellContents = cells.map((_, cell) => 
            $(cell).text().trim().replace(/\|/g, '\\|')
          ).get();
          
          markdown += `| ${cellContents.join(' | ')} |\n`;
          
          // Add header separator for first row
          if (rowIndex === 0) {
            markdown += `| ${cellContents.map(() => '---').join(' | ')} |\n`;
          }
        });
        
        return markdown + '\n';
      }
    });
  }

  async extract(url: string, options: GoogleDocsOptions = {}): Promise<CrawlResult> {
    const startTime = Date.now();
    const docId = this.extractDocumentId(url);
    
    if (!docId) {
      throw new Error('Invalid Google Docs URL - cannot extract document ID');
    }

    try {
      logger.debug('Extracting Google Docs content', { url, docId, useAPI: options.useGoogleAPI });

      let result: CrawlResult;
      
      if (options.useGoogleAPI && this.canUseGoogleAPI(options)) {
        result = await this.extractViaGoogleAPI(docId, options, startTime);
      } else {
        result = await this.extractViaHTMLExport(url, options, startTime);
      }

      // Post-process content for better markdown
      if (result.success && options.format !== 'raw') {
        result.content = this.enhanceMarkdown(result.content);
      }

      return result;

    } catch (error) {
      const extractTime = Date.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      
      logger.error('Enhanced Google Docs extraction failed', {
        url,
        docId,
        error: errorMessage,
        extractTime
      });

      return {
        success: false,
        url,
        content: '',
        metadata: {
          contentType: 'application/vnd.google-apps.document',
          wordCount: 0,
          crawlTime: extractTime
        },
        error: errorMessage
      };
    }
  }

  private async extractViaGoogleAPI(docId: string, options: GoogleDocsOptions, startTime: number): Promise<CrawlResult> {
    // Initialize Google API clients if not already done
    if (!this.docsClient || !this.driveClient) {
      await this.initializeGoogleClients(options);
    }

    // Get document content
    const docsResponse = await this.docsClient.documents.get({
      documentId: docId,
    });

    const document = docsResponse.data;
    const title = document.title || 'Google Doc';
    
    // Process document content
    const content = this.processGoogleDocsContent(document);
    
    // Get document metadata
    const driveResponse = await this.driveClient.files.get({
      fileId: docId,
      fields: 'name,createdTime,modifiedTime,size,mimeType'
    });

    const extractTime = Date.now() - startTime;
    const wordCount = content.split(/\s+/).filter(word => word.length > 0).length;

    return {
      success: true,
      url: `https://docs.google.com/document/d/${docId}`,
      title,
      content,
      metadata: {
        contentType: 'application/vnd.google-apps.document',
        wordCount,
        crawlTime: extractTime,
        googleDocs: {
          documentId: docId,
          createdTime: driveResponse.data.createdTime,
          modifiedTime: driveResponse.data.modifiedTime,
          apiExtraction: true
        }
      }
    };
  }

  private async extractViaHTMLExport(url: string, options: GoogleDocsOptions, startTime: number): Promise<CrawlResult> {
    const docId = this.extractDocumentId(url);
    const exportUrl = `https://docs.google.com/document/d/${docId}/export?format=html`;
    
    const response = await axios.get(exportUrl, {
      headers: {
        'User-Agent': config.crawler.userAgent,
      },
      timeout: options.timeout || config.crawler.requestTimeout,
    });

    const $ = cheerio.load(response.data);
    
    // Remove scripts and styles
    $('script, style').remove();
    
    // Extract title
    const title = $('title').text().trim() || 'Google Doc';
    
    // Convert to markdown using enhanced rules
    let content = '';
    if (options.format === 'raw') {
      content = $.text();
    } else {
      content = this.turndownService.turndown(response.data);
    }

    const extractTime = Date.now() - startTime;
    const wordCount = content.split(/\s+/).filter(word => word.length > 0).length;

    // Extract links for recursive crawling
    const links = this.extractGoogleDocsLinks($);

    return {
      success: true,
      url,
      title,
      content,
      metadata: {
        contentType: 'application/vnd.google-apps.document',
        wordCount,
        crawlTime: extractTime,
        links,
        googleDocs: {
          documentId: docId || undefined,
          apiExtraction: false
        }
      }
    };
  }

  private async initializeGoogleClients(options: GoogleDocsOptions): Promise<void> {
    let auth;

    if (options.serviceAccountKey) {
      // Use service account authentication
      auth = new google.auth.GoogleAuth({
        keyFile: options.serviceAccountKey,
        scopes: [
          'https://www.googleapis.com/auth/documents.readonly',
          'https://www.googleapis.com/auth/drive.readonly'
        ]
      });
    } else if (options.oauthCredentials) {
      // Use OAuth 2.0 authentication
      const oauth2Client = new google.auth.OAuth2(
        options.oauthCredentials.clientId,
        options.oauthCredentials.clientSecret
      );
      
      oauth2Client.setCredentials({
        refresh_token: options.oauthCredentials.refreshToken
      });
      
      auth = oauth2Client;
    } else {
      // Try Application Default Credentials
      auth = new google.auth.GoogleAuth({
        scopes: [
          'https://www.googleapis.com/auth/documents.readonly',
          'https://www.googleapis.com/auth/drive.readonly'
        ]
      });
    }

    this.docsClient = google.docs({ version: 'v1', auth });
    this.driveClient = google.drive({ version: 'v3', auth });
  }

  private processGoogleDocsContent(document: any): string {
    // Process Google Docs API document structure
    let content = '';
    
    if (document.body && document.body.content) {
      content = this.processStructuralElements(document.body.content);
    }
    
    return content;
  }

  private processStructuralElements(elements: any[]): string {
    let result = '';
    
    for (const element of elements) {
      if (element.paragraph) {
        result += this.processParagraph(element.paragraph) + '\n';
      } else if (element.table) {
        result += this.processTable(element.table) + '\n';
      } else if (element.tableOfContents) {
        result += this.processTableOfContents(element.tableOfContents) + '\n';
      }
    }
    
    return result;
  }

  private processParagraph(paragraph: any): string {
    let text = '';
    
    if (paragraph.elements) {
      for (const element of paragraph.elements) {
        if (element.textRun) {
          text += element.textRun.content || '';
        } else if (element.inlineObjectElement) {
          // Handle inline objects like images
          text += this.processInlineObject(element.inlineObjectElement);
        }
      }
    }
    
    // Apply paragraph styling
    if (paragraph.paragraphStyle) {
      text = this.applyParagraphStyling(text, paragraph.paragraphStyle);
    }
    
    return text;
  }

  private processTable(table: any): string {
    let markdown = '\n';
    
    if (table.tableRows) {
      table.tableRows.forEach((row: any, rowIndex: number) => {
        if (row.tableCells) {
          const cells = row.tableCells.map((cell: any) => {
            if (cell.content) {
              return this.processStructuralElements(cell.content).trim().replace(/\|/g, '\\|');
            }
            return '';
          });
          
          markdown += `| ${cells.join(' | ')} |\n`;
          
          // Add header separator for first row
          if (rowIndex === 0) {
            markdown += `| ${cells.map(() => '---').join(' | ')} |\n`;
          }
        }
      });
    }
    
    return markdown;
  }

  private processTableOfContents(toc: any): string {
    // Process table of contents
    return '## Table of Contents\n\n';
  }

  private processInlineObject(inlineObject: any): string {
    // Handle images and other inline objects
    return '[Image]';
  }

  private applyParagraphStyling(text: string, style: any): string {
    if (!text.trim()) return text;
    
    // Apply heading styles
    if (style.namedStyleType) {
      switch (style.namedStyleType) {
        case 'HEADING_1': return `# ${text}`;
        case 'HEADING_2': return `## ${text}`;
        case 'HEADING_3': return `### ${text}`;
        case 'HEADING_4': return `#### ${text}`;
        case 'HEADING_5': return `##### ${text}`;
        case 'HEADING_6': return `###### ${text}`;
      }
    }
    
    return text;
  }

  private extractDocumentId(url: string): string | null {
    const patterns = [
      /\/document\/d\/([a-zA-Z0-9-_]+)/,
      /id=([a-zA-Z0-9-_]+)/,
    ];
    
    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) {
        return match[1];
      }
    }
    
    return null;
  }

  private extractGoogleDocsLinks($: cheerio.CheerioAPI): string[] {
    return $('a[href]').map((_, el) => $(el).attr('href')).get()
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
      })
      .filter(href => this.extractDocumentId(href) !== null);
  }

  private normalizeAnchorLink(id: string): string {
    // Convert Google Docs header IDs to valid markdown anchor links
    return id
      .toLowerCase()
      .replace(/^h\./, '') // Remove 'h.' prefix
      .replace(/[^a-z0-9-_]/g, '-') // Replace non-alphanumeric with hyphens
      .replace(/-+/g, '-') // Collapse multiple hyphens
      .replace(/^-|-$/g, ''); // Remove leading/trailing hyphens
  }

  private enhanceMarkdown(content: string): string {
    // Post-process markdown for better quality
    return content
      .replace(/\n{3,}/g, '\n\n') // Normalize multiple newlines
      .replace(/^[ \t]+$/gm, '') // Remove whitespace-only lines
      .trim();
  }

  private canUseGoogleAPI(options: GoogleDocsOptions): boolean {
    return !!(options.serviceAccountKey || options.oauthCredentials);
  }
}