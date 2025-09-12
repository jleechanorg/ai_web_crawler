"""
Enhanced Google Docs scraper with API authentication, image processing, and link improvements.
Inspired by gdocs-md-cli patterns while maintaining MCP integration.
"""
import requests
import re
import os
import json
from urllib.parse import urljoin, urlparse, quote
from pathlib import Path
from bs4 import BeautifulSoup
from markdownify import markdownify
import time
import logging

# Google API imports (optional - graceful fallback if not available)
try:
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials
    from google_auth_oauthlib.flow import InstalledAppFlow
    from googleapiclient.discovery import build
    from google.auth import default
    GOOGLE_API_AVAILABLE = True
except ImportError:
    GOOGLE_API_AVAILABLE = False
    logging.warning("Google API libraries not available. Using HTML export method only.")

# PIL for image processing (optional)
try:
    from PIL import Image
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False
    logging.warning("Pillow not available. Image processing features disabled.")


class GoogleDocsScraper:
    def __init__(self, auth_mode='html_export', credentials_path=None, download_images=False, fix_links=True):
        """
        Initialize Google Docs scraper with enhanced capabilities.
        
        Args:
            auth_mode: 'html_export' (default), 'api_adc', or 'api_oauth'
            credentials_path: Path to OAuth credentials file (for api_oauth mode)
            download_images: Whether to download images locally
            fix_links: Whether to fix Google Docs specific link issues
        """
        self.auth_mode = auth_mode
        self.credentials_path = credentials_path
        self.download_images = download_images
        self.fix_links = fix_links
        self.visited_urls = set()
        self.image_cache = {}
        self.last_api_call = 0
        self.min_api_interval = 0.1  # Minimum 100ms between API calls
        
        # HTTP session setup
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        })
        
        # Google API service (initialized if needed)
        self.docs_service = None
        self.drive_service = None
        
        # Initialize Google API if requested and available
        if auth_mode.startswith('api_') and GOOGLE_API_AVAILABLE:
            self._init_google_api()
    
    def _init_google_api(self):
        """Initialize Google API services with authentication."""
        try:
            creds = None
            scopes = ['https://www.googleapis.com/auth/documents.readonly',
                     'https://www.googleapis.com/auth/drive.readonly']
            
            if self.auth_mode == 'api_adc':
                # Application Default Credentials
                creds, _ = default(scopes=scopes)
                logging.info("Using Application Default Credentials")
            elif self.auth_mode == 'api_oauth' and self.credentials_path:
                # OAuth flow with secure token storage
                token_file = os.path.join(os.path.expanduser('~'), '.ai_crawler_token.json')
                if os.path.exists(token_file):
                    # Set secure permissions (owner read/write only)
                    os.chmod(token_file, 0o600)
                    creds = Credentials.from_authorized_user_file(token_file, scopes)
                
                if not creds or not creds.valid:
                    if creds and creds.expired and creds.refresh_token:
                        creds.refresh(Request())
                    else:
                        if not self.credentials_path or not os.path.exists(self.credentials_path):
                            raise ValueError("OAuth credentials file is required for api_oauth mode")
                        flow = InstalledAppFlow.from_client_secrets_file(
                            self.credentials_path, scopes)
                        creds = flow.run_local_server(port=0)
                    
                    # Save credentials securely in user's home directory
                    with open(token_file, 'w') as token:
                        token.write(creds.to_json())
                    # Ensure secure permissions (owner read/write only)
                    os.chmod(token_file, 0o600)
                    logging.info(f"Credentials saved securely to {token_file}")
                
                logging.info("Using OAuth 2.0 credentials")
            
            if creds:
                self.docs_service = build('docs', 'v1', credentials=creds)
                self.drive_service = build('drive', 'v3', credentials=creds)
                logging.info("Google API services initialized successfully")
            else:
                logging.warning("Failed to initialize Google API credentials")
                
        except Exception as e:
            logging.warning(f"Google API initialization failed: {e}. Falling back to HTML export.")
            self.auth_mode = 'html_export'
    
    def convert_google_docs_url(self, url):
        """Convert various Google Docs URL formats to export format."""
        # Extract document ID from various formats
        doc_id_pattern = r'/document/d/([a-zA-Z0-9-_]+)'
        match = re.search(doc_id_pattern, url)
        
        if match:
            doc_id = match.group(1)
            # Convert to export URL for HTML
            return f"https://docs.google.com/document/d/{doc_id}/export?format=html"
        
        return url
    
    def extract_document_id(self, url):
        """Extract and validate document ID from Google Docs URL."""
        # Enhanced pattern to validate proper Google Docs document ID format
        doc_id_pattern = r'/document/d/([a-zA-Z0-9-_]{25,})/'
        match = re.search(doc_id_pattern, url + '/')
        
        if match:
            doc_id = match.group(1)
            # Additional validation: Google Docs IDs are typically 44 characters
            if len(doc_id) >= 25 and len(doc_id) <= 50 and re.match(r'^[a-zA-Z0-9-_]+$', doc_id):
                return doc_id
            else:
                logging.warning(f"Invalid document ID format: {doc_id}")
                return None
        
        logging.error(f"Could not extract valid document ID from URL: {url}")
        return None
    
    def scrape_google_doc_api(self, url):
        """Scrape Google Doc using API (for authenticated access)."""
        if not self.docs_service:
            logging.warning("Google Docs API not available, falling back to HTML export")
            return self.scrape_google_doc_html(url)
        
        doc_id = self.extract_document_id(url)
        if not doc_id:
            logging.error(f"Could not extract document ID from URL: {url}")
            return None, []
        
        if url in self.visited_urls:
            logging.info(f"Already visited: {url}")
            return None, []
        
        self.visited_urls.add(url)
        
        try:
            # Rate limiting for API calls
            current_time = time.time()
            time_since_last_call = current_time - self.last_api_call
            if time_since_last_call < self.min_api_interval:
                time.sleep(self.min_api_interval - time_since_last_call)
            
            # Get document content via API
            document = self.docs_service.documents().get(documentId=doc_id).execute()
            self.last_api_call = time.time()
            
            # Convert API response to markdown
            markdown_content = self._convert_api_doc_to_markdown(document)
            
            # Extract linked documents
            links = self._extract_links_from_api_doc(document)
            
            # Process images if requested
            if self.download_images:
                markdown_content = self._process_images_in_markdown(markdown_content, doc_id)
            
            # Fix links if requested
            if self.fix_links:
                markdown_content = self._fix_google_docs_links(markdown_content)
            
            return markdown_content, links
            
        except Exception as e:
            logging.error(f"Error scraping {url} via API: {str(e)}")
            logging.info("Falling back to HTML export method")
            return self.scrape_google_doc_html(url)
    
    def scrape_google_doc(self, url):
        """Main method to scrape Google Doc - chooses between API and HTML export."""
        if self.auth_mode.startswith('api_') and self.docs_service:
            return self.scrape_google_doc_api(url)
        else:
            return self.scrape_google_doc_html(url)
    
    def scrape_google_doc_html(self, url):
        """Scrape Google Doc using HTML export (legacy method)."""
        if url in self.visited_urls:
            logging.info(f"Already visited: {url}")
            return None, []
            
        self.visited_urls.add(url)
        
        try:
            export_url = self.convert_google_docs_url(url)
            logging.info(f"Fetching: {export_url}")
            
            response = self.session.get(export_url, timeout=30)
            response.raise_for_status()
            
            soup = BeautifulSoup(response.content, 'html.parser')
            
            # Remove script and style elements
            for script in soup(["script", "style"]):
                script.decompose()
            
            # Extract the main content
            content = soup.get_text()
            
            # Convert to markdown using markdownify
            markdown_content = markdownify(str(soup), heading_style="ATX")
            
            # Extract links that might be Google Docs
            links = self.extract_google_docs_links(soup)
            
            # Process images if requested  
            if self.download_images:
                doc_id = self.extract_document_id(url)
                if doc_id:
                    markdown_content = self._process_images_in_markdown(markdown_content, doc_id)
            
            # Fix links if requested
            if self.fix_links:
                markdown_content = self._fix_google_docs_links(markdown_content)
            
            return markdown_content, links
            
        except Exception as e:
            logging.error(f"Error scraping {url}: {str(e)}")
            return None, []
    
    def extract_google_docs_links(self, soup):
        """Extract Google Docs links from the content."""
        links = []
        
        # Find all links
        for link in soup.find_all('a', href=True):
            href = link['href']
            
            # Check if it's a Google Docs link
            if 'docs.google.com/document' in href:
                # Clean up the URL
                if href.startswith('https://www.google.com/url?q='):
                    # Extract the actual URL from Google's redirect
                    match = re.search(r'q=([^&]+)', href)
                    if match:
                        import urllib.parse
                        href = urllib.parse.unquote(match.group(1))
                
                if href not in self.visited_urls:
                    links.append(href)
        
        return links
    
    def _convert_api_doc_to_markdown(self, document):
        """Convert Google Docs API response to markdown."""
        content = document.get('body', {}).get('content', [])
        markdown_parts = []
        
        for element in content:
            if 'paragraph' in element:
                paragraph = element['paragraph']
                text_parts = []
                
                for text_element in paragraph.get('elements', []):
                    if 'textRun' in text_element:
                        text_content = text_element['textRun'].get('content', '')
                        text_style = text_element['textRun'].get('textStyle', {})
                        
                        # Apply formatting
                        if text_style.get('bold'):
                            text_content = f"**{text_content.strip()}**"
                        if text_style.get('italic'):
                            text_content = f"*{text_content.strip()}*"
                        
                        text_parts.append(text_content)
                
                paragraph_text = ''.join(text_parts).strip()
                
                # Handle paragraph styles (headings)
                paragraph_style = paragraph.get('paragraphStyle', {})
                named_style = paragraph_style.get('namedStyleType', '')
                
                if named_style.startswith('HEADING_'):
                    level = named_style.split('_')[1]
                    heading_level = min(int(level), 6) if level.isdigit() else 1
                    paragraph_text = f"{'#' * heading_level} {paragraph_text}"
                
                if paragraph_text:
                    markdown_parts.append(paragraph_text)
            
            elif 'table' in element:
                # Simple table handling
                table_content = self._convert_table_to_markdown(element['table'])
                markdown_parts.append(table_content)
        
        return '\n\n'.join(markdown_parts)
    
    def _convert_table_to_markdown(self, table):
        """Convert API table to markdown table."""
        rows = []
        for row in table.get('tableRows', []):
            cells = []
            for cell in row.get('tableCells', []):
                cell_content = []
                for content in cell.get('content', []):
                    if 'paragraph' in content:
                        text_parts = []
                        for element in content['paragraph'].get('elements', []):
                            if 'textRun' in element:
                                text_parts.append(element['textRun'].get('content', ''))
                        cell_content.append(''.join(text_parts).strip())
                cells.append(' '.join(cell_content))
            rows.append('| ' + ' | '.join(cells) + ' |')
        
        if rows:
            # Add header separator after first row
            if len(rows) > 1:
                header_sep = '| ' + ' | '.join(['---'] * len(rows[0].split('|')[1:-1])) + ' |'
                rows.insert(1, header_sep)
        
        return '\n'.join(rows)
    
    def _extract_links_from_api_doc(self, document):
        """Extract Google Docs links from API document."""
        links = []
        content = document.get('body', {}).get('content', [])
        
        for element in content:
            if 'paragraph' in element:
                for text_element in element['paragraph'].get('elements', []):
                    if 'textRun' in text_element:
                        text_style = text_element['textRun'].get('textStyle', {})
                        link = text_style.get('link', {})
                        url = link.get('url', '')
                        
                        if url and 'docs.google.com/document' in url:
                            if url not in self.visited_urls:
                                links.append(url)
        
        return links
    
    def _process_images_in_markdown(self, markdown_content, doc_id):
        """Download and process images in markdown content."""
        if not PIL_AVAILABLE:
            logging.warning("PIL not available, skipping image processing")
            return markdown_content
        
        # Find image URLs in markdown
        image_pattern = r'!\[([^\]]*)\]\(([^\)]+)\)'
        
        def replace_image(match):
            alt_text = match.group(1)
            image_url = match.group(2)
            
            try:
                # Download and save image
                local_path = self._download_image(image_url, doc_id, alt_text)
                if local_path:
                    return f"![{alt_text}]({local_path})"
            except Exception as e:
                logging.warning(f"Failed to process image {image_url}: {e}")
            
            return match.group(0)  # Return original if failed
        
        return re.sub(image_pattern, replace_image, markdown_content)
    
    def _download_image(self, image_url, doc_id, alt_text):
        """Download image and return local path with security validation."""
        if image_url in self.image_cache:
            return self.image_cache[image_url]
        
        try:
            # Validate image URL
            if not image_url.startswith(('http://', 'https://')):
                logging.error(f"Invalid image URL protocol: {image_url}")
                return None
            
            response = self.session.get(image_url, timeout=30)
            response.raise_for_status()
            
            # Validate content type
            content_type = response.headers.get('content-type', '')
            if not any(ct in content_type.lower() for ct in ['image/jpeg', 'image/png', 'image/gif', 'image/webp']):
                logging.warning(f"Unexpected content type for image: {content_type}")
                return None
            
            # Generate secure filename
            if alt_text:
                # Sanitize alt text for filename
                filename = re.sub(r'[^\w\-_\.]', '_', alt_text[:50])  # Limit length
                filename = filename.strip('._')  # Remove leading/trailing dots/underscores
            else:
                filename = f"image_{len(self.image_cache)}"
            
            # Ensure filename is not empty
            if not filename:
                filename = f"image_{len(self.image_cache)}"
            
            # Determine file extension securely
            if 'jpeg' in content_type or 'jpg' in content_type:
                filename += '.jpg'
            elif 'png' in content_type:
                filename += '.png'
            elif 'gif' in content_type:
                filename += '.gif'
            elif 'webp' in content_type:
                filename += '.webp'
            else:
                filename += '.jpg'  # default
            
            # Create secure images directory with validation
            if not doc_id or not re.match(r'^[a-zA-Z0-9-_]+$', doc_id):
                logging.error(f"Invalid doc_id for image directory: {doc_id}")
                return None
                
            images_dir = f"images_{doc_id[:20]}"  # Limit directory name length
            
            # Validate directory path
            abs_images_dir = os.path.abspath(images_dir)
            current_dir = os.path.abspath('.')
            if not abs_images_dir.startswith(current_dir):
                logging.error(f"Invalid image directory path: {abs_images_dir}")
                return None
                
            os.makedirs(images_dir, exist_ok=True)
            
            local_path = os.path.join(images_dir, filename)
            
            # Final path validation
            abs_local_path = os.path.abspath(local_path)
            if not abs_local_path.startswith(abs_images_dir):
                logging.error(f"Path traversal attempt detected: {local_path}")
                return None
            
            # Limit file size (10MB max)
            content_length = response.headers.get('content-length')
            if content_length and int(content_length) > 10 * 1024 * 1024:
                logging.error(f"Image too large: {content_length} bytes")
                return None
            
            with open(local_path, 'wb') as f:
                f.write(response.content)
            
            # Set secure file permissions
            os.chmod(local_path, 0o644)
            
            self.image_cache[image_url] = local_path
            logging.info(f"Downloaded image: {local_path}")
            return local_path
            
        except Exception as e:
            logging.error(f"Failed to download image {image_url}: {e}")
            return None
    
    def _fix_google_docs_links(self, markdown_content):
        """Fix Google Docs specific link issues."""
        # Fix header links that Google Docs creates incorrectly
        # Pattern: [text](https://docs.google.com/document/d/DOC_ID/edit#heading=h.HEADING_ID)
        header_link_pattern = r'\[([^\]]+)\]\(https://docs\.google\.com/document/d/[^/]+/edit#heading=h\.[^\)]+\)'
        
        def fix_header_link(match):
            text = match.group(1)
            # Convert to proper markdown header link
            anchor = re.sub(r'[^\w\-_]', '-', text.lower())
            return f"[{text}](#{anchor})"
        
        markdown_content = re.sub(header_link_pattern, fix_header_link, markdown_content)
        
        # Fix Google redirect URLs
        redirect_pattern = r'\[([^\]]+)\]\(https://www\.google\.com/url\?q=([^&]+)&[^\)]*\)'
        
        def fix_redirect_link(match):
            text = match.group(1)
            url = match.group(2)
            # URL decode the actual URL
            import urllib.parse
            decoded_url = urllib.parse.unquote(url)
            return f"[{text}]({decoded_url})"
        
        markdown_content = re.sub(redirect_pattern, fix_redirect_link, markdown_content)
        
        return markdown_content
    
    def crawl_recursive(self, start_url, max_depth=3, delay=1):
        """Recursively crawl Google Docs starting from a URL."""
        crawl_queue = [(start_url, 0)]  # (url, depth)
        all_content = {}
        
        while crawl_queue:
            current_url, depth = crawl_queue.pop(0)
            
            if depth > max_depth:
                continue
                
            logging.info(f"Crawling (depth {depth}): {current_url}")
            
            content, links = self.scrape_google_doc(current_url)
            
            if content:
                # Generate a filename from the URL
                filename = self.generate_filename(current_url)
                all_content[filename] = {
                    'content': content,
                    'url': current_url,
                    'depth': depth
                }
                
                # Add discovered links to queue
                for link in links:
                    if link not in self.visited_urls:
                        crawl_queue.append((link, depth + 1))
            
            # Be respectful with delays
            if delay > 0:
                time.sleep(delay)
        
        return all_content
    
    def generate_filename(self, url):
        """Generate a safe filename from URL."""
        # Extract document ID or create from URL
        doc_id_pattern = r'/document/d/([a-zA-Z0-9-_]+)'
        match = re.search(doc_id_pattern, url)
        
        if match:
            return f"doc_{match.group(1)}.md"
        else:
            # Fallback: create filename from URL
            safe_url = re.sub(r'[^\w\-_\.]', '_', url.split('/')[-1])
            return f"doc_{safe_url}.md"
    
    def save_content(self, all_content, output_dir="output"):
        """Save all crawled content to files with enhanced metadata."""
        
        os.makedirs(output_dir, exist_ok=True)
        
        # Save individual files
        for filename, data in all_content.items():
            filepath = os.path.join(output_dir, filename)
            
            with open(filepath, 'w', encoding='utf-8') as f:
                f.write(f"# Document from: {data['url']}\n")
                f.write(f"# Crawl depth: {data['depth']}\n")
                f.write(f"# Authentication method: {self.auth_mode}\n")
                f.write(f"# Image processing: {'enabled' if self.download_images else 'disabled'}\n")
                f.write(f"# Link fixing: {'enabled' if self.fix_links else 'disabled'}\n\n")
                f.write(data['content'])
            
            logging.info(f"Saved: {filepath}")
        
        # Create a combined file
        combined_path = os.path.join(output_dir, "combined_crawl.md")
        with open(combined_path, 'w', encoding='utf-8') as f:
            f.write("# Combined Web Crawl Results\n\n")
            
            for filename, data in sorted(all_content.items(), key=lambda x: x[1]['depth']):
                f.write(f"## {filename}\n")
                f.write(f"Source: {data['url']} (depth: {data['depth']})\n\n")
                f.write(data['content'])
                f.write("\n\n---\n\n")
        
        logging.info(f"Combined file saved: {combined_path}")
        return len(all_content)
    
    def cleanup(self):
        """Clean up resources and close connections."""
        try:
            if hasattr(self, 'session') and self.session:
                self.session.close()
                logging.debug("HTTP session closed")
        except Exception as e:
            logging.warning(f"Error during cleanup: {e}")
    
    def __enter__(self):
        """Context manager entry."""
        return self
    
    def __exit__(self, exc_type, exc_val, exc_tb):
        """Context manager exit with cleanup."""
        self.cleanup()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    
    # Use context manager for proper resource cleanup
    with GoogleDocsScraper() as scraper:
        test_url = "https://docs.google.com/document/d/1rsaK53T3Lg5KoGwvf8ukOUvbELRtH-V0LnOIFDxBryE/mobilebasic"
        
        results = scraper.crawl_recursive(test_url, max_depth=2)
        count = scraper.save_content(results)
        
        print(f"Crawled and saved {count} documents")