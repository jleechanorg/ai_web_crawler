"""
General website scraper that converts web pages to markdown.
"""
import requests
import re
from urllib.parse import urljoin, urlparse, urlencode
from bs4 import BeautifulSoup
from markdownify import markdownify
import time
import logging


class WebsiteScraper:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        })
        self.visited_urls = set()
        
    def scrape_website(self, url):
        """Scrape a website and return content and links."""
        if url in self.visited_urls:
            logging.info(f"Already visited: {url}")
            return None, []
            
        self.visited_urls.add(url)
        
        try:
            logging.info(f"Fetching: {url}")
            
            response = self.session.get(url, timeout=30)
            response.raise_for_status()
            
            soup = BeautifulSoup(response.content, 'html.parser')
            
            # Remove script, style, nav, footer, header elements for cleaner content
            for element in soup(["script", "style", "nav", "footer", "header", "aside"]):
                element.decompose()
            
            # Try to find main content area
            main_content = soup.find('main') or soup.find('article') or soup.find('div', class_=re.compile(r'content|main|article'))
            
            if main_content:
                content_soup = main_content
            else:
                # Remove common navigation/sidebar elements
                for element in soup.find_all(['div', 'section'], class_=re.compile(r'nav|menu|sidebar|widget|advertisement|ad|social')):
                    element.decompose()
                content_soup = soup
            
            # Convert to markdown using markdownify
            markdown_content = markdownify(str(content_soup), heading_style="ATX")
            
            # Clean up the markdown
            markdown_content = self.clean_markdown(markdown_content)
            
            # Extract links for potential crawling
            links = self.extract_internal_links(soup, url)
            
            return markdown_content, links
            
        except Exception as e:
            logging.error(f"Error scraping {url}: {str(e)}")
            return None, []
    
    def clean_markdown(self, content):
        """Clean up markdown content."""
        # Remove excessive newlines
        content = re.sub(r'\n\s*\n\s*\n', '\n\n', content)
        
        # Remove empty links
        content = re.sub(r'\[\]\([^)]*\)', '', content)
        
        # Clean up whitespace
        content = content.strip()
        
        return content
    
    def extract_internal_links(self, soup, base_url):
        """Extract internal links from the same domain."""
        links = []
        base_domain = urlparse(base_url).netloc
        
        for link in soup.find_all('a', href=True):
            href = link['href']
            
            # Convert relative URLs to absolute
            full_url = urljoin(base_url, href)
            parsed_url = urlparse(full_url)
            
            # Only include links from the same domain
            if parsed_url.netloc == base_domain:
                # Skip common non-content URLs
                if not any(skip in full_url.lower() for skip in ['#', 'javascript:', 'mailto:', 'tel:', '.pdf', '.jpg', '.png', '.gif']):
                    if full_url not in self.visited_urls:
                        links.append(full_url)
        
        return links
    
    def crawl_recursive(self, start_url, max_depth=2, max_pages=10, delay=1):
        """Recursively crawl a website starting from a URL."""
        crawl_queue = [(start_url, 0)]  # (url, depth)
        all_content = {}
        pages_crawled = 0
        
        while crawl_queue and pages_crawled < max_pages:
            current_url, depth = crawl_queue.pop(0)
            
            if depth > max_depth:
                continue
                
            logging.info(f"Crawling (depth {depth}): {current_url}")
            
            content, links = self.scrape_website(current_url)
            
            if content:
                # Generate a filename from the URL
                filename = self.generate_filename(current_url)
                all_content[filename] = {
                    'content': content,
                    'url': current_url,
                    'depth': depth
                }
                
                pages_crawled += 1
                
                # Add discovered links to queue (only if we haven't hit max pages)
                if pages_crawled < max_pages:
                    for link in links[:5]:  # Limit to 5 links per page to avoid explosion
                        if link not in self.visited_urls:
                            crawl_queue.append((link, depth + 1))
            
            # Be respectful with delays
            if delay > 0:
                time.sleep(delay)
        
        return all_content
    
    def generate_filename(self, url):
        """Generate a safe filename from URL."""
        parsed = urlparse(url)
        
        # Use path or domain
        if parsed.path and parsed.path != '/':
            filename_base = parsed.path.strip('/').replace('/', '_')
        else:
            filename_base = parsed.netloc.replace('.', '_')
        
        # Clean up filename
        safe_filename = re.sub(r'[^\w\-_\.]', '_', filename_base)
        safe_filename = re.sub(r'_+', '_', safe_filename)  # Remove multiple underscores
        
        return f"page_{safe_filename}.md"
    
    def save_content(self, all_content, output_dir="output"):
        """Save all crawled content to files."""
        import os
        
        os.makedirs(output_dir, exist_ok=True)
        
        # Save individual files
        for filename, data in all_content.items():
            filepath = os.path.join(output_dir, filename)
            
            with open(filepath, 'w', encoding='utf-8') as f:
                f.write(f"# Page from: {data['url']}\n")
                f.write(f"# Crawl depth: {data['depth']}\n\n")
                f.write(data['content'])
            
            logging.info(f"Saved: {filepath}")
        
        # Create a combined file
        combined_path = os.path.join(output_dir, "combined_crawl.md")
        with open(combined_path, 'w', encoding='utf-8') as f:
            f.write("# Combined Website Crawl Results\n\n")
            
            for filename, data in sorted(all_content.items(), key=lambda x: x[1]['depth']):
                f.write(f"## {filename}\n")
                f.write(f"Source: {data['url']} (depth: {data['depth']})\n\n")
                f.write(data['content'])
                f.write("\n\n---\n\n")
        
        logging.info(f"Combined file saved: {combined_path}")
        return len(all_content)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    scraper = WebsiteScraper()
    test_url = "https://example.com"
    
    results = scraper.crawl_recursive(test_url, max_depth=1, max_pages=5)
    count = scraper.save_content(results)
    
    print(f"Crawled and saved {count} pages")