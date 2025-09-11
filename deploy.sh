#!/bin/bash

# Universal WebCrawler MCP Server Deployment Script
set -e

echo "🚀 Deploying Universal WebCrawler MCP Server to Google Cloud Run..."

# Check if gcloud is installed
if ! command -v gcloud &> /dev/null; then
    echo "❌ gcloud CLI is not installed. Please install it first:"
    echo "   https://cloud.google.com/sdk/docs/install"
    exit 1
fi

# Check if user is authenticated
if ! gcloud auth list --filter=status:ACTIVE --format="value(account)" | grep -q .; then
    echo "❌ Not authenticated with gcloud. Please run:"
    echo "   gcloud auth login"
    exit 1
fi

# Get project ID
PROJECT_ID=$(gcloud config get-value project)
if [ -z "$PROJECT_ID" ]; then
    echo "❌ No project set. Please run:"
    echo "   gcloud config set project YOUR_PROJECT_ID"
    exit 1
fi

echo "📋 Project ID: $PROJECT_ID"

# Enable required APIs
echo "🔧 Enabling required APIs..."
gcloud services enable cloudbuild.googleapis.com \
    run.googleapis.com \
    containerregistry.googleapis.com \
    --quiet

# Build the project
echo "🏗️ Building TypeScript project..."
npm run build

# Deploy using Cloud Build
echo "☁️ Deploying to Cloud Run..."
gcloud builds submit --config cloudbuild.yaml --timeout=20m

# Get service URL
SERVICE_URL=$(gcloud run services describe webcrawler-mcp --region=us-central1 --format="value(status.url)")

echo ""
echo "✅ Deployment successful!"
echo ""
echo "🌐 Service URL: $SERVICE_URL"
echo "🏥 Health Check: $SERVICE_URL/health"
echo ""
echo "📋 To register this MCP server remotely, use:"
echo "   Server URL: $SERVICE_URL"
echo ""
echo "🔧 For Claude Desktop integration, add to your configuration:"
echo '   {'
echo '     "mcpServers": {'
echo '       "webcrawler": {'
echo '         "command": "node",'
echo '         "args": ["'$(pwd)'/dist/server.js"]'
echo '       }'
echo '     }'
echo '   }'
echo ""
echo "🎉 Your Universal WebCrawler MCP Server is now live!"