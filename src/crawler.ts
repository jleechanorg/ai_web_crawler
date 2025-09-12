import axios from 'axios';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';

export interface CrawlResult {
  success: boolean;
  url: string;
  title?: string;
  content: string;
  error?: string;
}

export class WebCrawler {
  private turndownService: TurndownService;

  constructor() {
    this.turndownService = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced'
    });
  }

  async crawl(url: string): Promise<CrawlResult> {
    try {
      // Simple URL validation
      new URL(url);

      const response = await axios.get(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; WebCrawler/1.0)'
        },
        timeout: 30000
      });

      const $ = cheerio.load(response.data);

      // Remove unwanted elements
      $('script, style, nav, footer').remove();

      // Extract title
      const title = $('title').text().trim() || $('h1').first().text().trim() || 'Untitled';

      // Convert to markdown
      const bodyHtml = $('body').html() || response.data;
      const content = this.turndownService.turndown(bodyHtml);

      return {
        success: true,
        url,
        title,
        content
      };

    } catch (error) {
      return {
        success: false,
        url,
        content: '',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }
}