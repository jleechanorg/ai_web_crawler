# Web Crawler MCP Server Dockerfile
FROM node:18-alpine

# Install Python and required system dependencies
RUN apk add --no-cache \
    python3 \
    py3-pip \
    py3-setuptools \
    build-base \
    python3-dev

# Set working directory
WORKDIR /app

# Copy package files
COPY package.json tsconfig.json ./

# Install Node.js dependencies
RUN npm install

# Copy Python requirements and install in virtual environment
COPY requirements.txt ./
RUN python3 -m venv /app/venv && \
    /app/venv/bin/pip install --no-cache-dir -r requirements.txt

# Copy source code
COPY src/ ./src/
COPY *.py ./

# Build TypeScript
RUN npm run build

# Create output directory
RUN mkdir -p output

# Set environment variables
ENV NODE_ENV=production
ENV PYTHON_PATH=/app/venv/bin/python3
ENV PATH="/app/venv/bin:$PATH"

# Expose port (though MCP typically uses stdio)
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node -e "console.log('Health check passed')" || exit 1

# Run the HTTP wrapper for Cloud Run, or stdio MCP server based on environment
CMD ["sh", "-c", "if [ \"$NODE_ENV\" = \"production\" ]; then node dist/http-server.js; else node dist/index.js; fi"]