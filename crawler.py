#!/usr/bin/env python3
"""
Main crawler CLI interface.
"""
import argparse
import logging
import sys
from google_docs_scraper import GoogleDocsScraper
from website_scraper import WebsiteScraper


def main():
    parser = argparse.ArgumentParser(description='AI Web Crawler for Google Docs and websites')
    parser.add_argument('url', help='Starting URL to crawl')
    parser.add_argument('--max-depth', type=int, default=3, help='Maximum crawl depth (default: 3)')
    parser.add_argument('--delay', type=float, default=1.0, help='Delay between requests in seconds (default: 1.0)')
    parser.add_argument('--output-dir', default='output', help='Output directory for markdown files (default: output)')
    parser.add_argument('--max-pages', type=int, default=10, help='Maximum pages to crawl for websites (default: 10)')
    parser.add_argument('--verbose', '-v', action='store_true', help='Enable verbose logging')
    
    args = parser.parse_args()
    
    # Set up logging
    log_level = logging.DEBUG if args.verbose else logging.INFO
    logging.basicConfig(
        level=log_level,
        format='%(asctime)s - %(levelname)s - %(message)s'
    )
    
    # Determine crawler type based on URL
    if 'docs.google.com/document' in args.url:
        crawler_type = 'google_docs'
        scraper = GoogleDocsScraper()
    else:
        crawler_type = 'website'
        scraper = WebsiteScraper()
    
    try:
        print(f"Starting {crawler_type} crawl from: {args.url}")
        print(f"Max depth: {args.max_depth}")
        print(f"Output directory: {args.output_dir}")
        if crawler_type == 'website':
            print(f"Max pages: {args.max_pages}")
        print()
        
        # Start crawling
        if crawler_type == 'google_docs':
            results = scraper.crawl_recursive(
                args.url, 
                max_depth=args.max_depth,
                delay=args.delay
            )
        else:
            results = scraper.crawl_recursive(
                args.url, 
                max_depth=args.max_depth,
                max_pages=args.max_pages,
                delay=args.delay
            )
        
        if not results:
            print("No content was crawled. Check the URL and try again.", file=sys.stderr)
            sys.exit(1)
        
        # Save results
        count = scraper.save_content(results, args.output_dir)
        
        content_type = "documents" if crawler_type == 'google_docs' else "pages"
        print(f"\n✅ Successfully crawled and saved {count} {content_type}")
        print(f"📁 Output saved to: {args.output_dir}/")
        print(f"📄 Combined file: {args.output_dir}/combined_crawl.md")
        
    except KeyboardInterrupt:
        print("\n❌ Crawl interrupted by user")
        sys.exit(1)
    except Exception as e:
        print(f"❌ Error during crawl: {str(e)}", file=sys.stderr)
        logging.exception("Full error details:")
        sys.exit(1)


if __name__ == "__main__":
    main()