#!/bin/bash
set -e

# --- Web Crawler MCP Server Deployment Script ---
# Deploys the Web Crawler MCP server to Google Cloud Run
# Usage: ./deploy.sh [stable|dev] [--no-secrets]

# --- Help Function ---
show_help() {
    echo "Web Crawler MCP Server Google Cloud Deployment Script"
    echo ""
    echo "Usage: ./deploy.sh [ENVIRONMENT] [OPTIONS]"
    echo ""
    echo "ENVIRONMENT:"
    echo "  dev     Deploy to development environment (default)"
    echo "  stable  Deploy to production environment"
    echo ""
    echo "OPTIONS:"
    echo "  --no-secrets    Skip secrets configuration"
    echo "  --help, -h      Show this help message"
    echo ""
    echo "Examples:"
    echo "  ./deploy.sh                    # Deploy to dev"
    echo "  ./deploy.sh dev                # Deploy to dev"
    echo "  ./deploy.sh stable             # Deploy to production"
    echo "  ./deploy.sh dev --no-secrets   # Deploy to dev without secrets"
    echo ""
    exit 0
}

# --- Configuration ---
ENVIRONMENT="dev" # Default environment
NO_SECRETS=false

# Parse arguments
for arg in "$@"; do
    case $arg in
        --help|-h)
            show_help
            ;;
        --no-secrets)
            NO_SECRETS=true
            echo "⚠️  Deploying without secrets configuration"
            ;;
        dev|stable)
            ENVIRONMENT="$arg"
            ;;
        *)
            echo "❌ Unknown argument: $arg"
            echo "💡 Use --help for usage information"
            exit 1
            ;;
    esac
done

BASE_SERVICE_NAME="web-crawler-mcp"
SERVICE_NAME="$BASE_SERVICE_NAME-$ENVIRONMENT"
PROJECT_ID=$(gcloud config get-value project)
REGION="${GOOGLE_CLOUD_REGION:-us-central1}"

# --- Validation ---
if [ ! -f "Dockerfile" ]; then
    echo "❌ Error: No Dockerfile found."
    echo "💡 Make sure you're running this from the web crawler root directory."
    exit 1
fi

if [ -z "$PROJECT_ID" ]; then
    echo "❌ Error: No Google Cloud project configured."
    echo "💡 Run: gcloud config set project YOUR_PROJECT_ID"
    exit 1
fi

# --- Deployment Details ---
echo "🚀 Web Crawler MCP Server Deployment"
echo "====================================="
echo "Service:      $SERVICE_NAME"
echo "Project:      $PROJECT_ID"
echo "Region:       $REGION"
echo "Environment:  $ENVIRONMENT"
echo "====================================="

# --- Build Step ---
IMAGE_TAG="gcr.io/$PROJECT_ID/$BASE_SERVICE_NAME:$ENVIRONMENT-$(date +%Y%m%d-%H%M%S)"
echo "🔨 Building container image..."
echo "📦 Image tag: $IMAGE_TAG"

# Build the container
gcloud builds submit . --tag "$IMAGE_TAG"

# --- Environment Variables ---
ENV_VARS="
    NODE_ENV=production
    MCP_SERVER_NAME=web-crawler
    MCP_SERVER_VERSION=1.0.0
    MAX_CONCURRENT_CRAWLS=10
    DEFAULT_OUTPUT_DIR=output
    MAX_CRAWL_DEPTH=5
    MAX_PAGES_PER_CRAWL=50
    DEFAULT_DELAY=1.0
    PYTHON_PATH=/usr/bin/python3
"

# --- Deploy Step ---
echo "🚢 Deploying to Cloud Run..."

# Prepare deployment command
DEPLOY_CMD="gcloud run deploy $SERVICE_NAME \
    --image $IMAGE_TAG \
    --platform managed \
    --region $REGION \
    --allow-unauthenticated \
    --memory=1Gi \
    --cpu=1 \
    --timeout=300 \
    --min-instances=0 \
    --max-instances=10 \
    --concurrency=10"

# Add environment variables
for env_var in $ENV_VARS; do
    if [ -n "$env_var" ]; then
        DEPLOY_CMD="$DEPLOY_CMD --set-env-vars=$env_var"
    fi
done

# Execute deployment
eval $DEPLOY_CMD

# --- Get Service URL ---
SERVICE_URL=$(gcloud run services describe "$SERVICE_NAME" --platform managed --region "$REGION" --format 'value(status.url)')

echo ""
echo "✅ Deployment Complete!"
echo "========================"
echo "🌐 Service URL: $SERVICE_URL"
echo "🔌 MCP Endpoint: $SERVICE_URL (stdio mode)"
echo ""
echo "📋 Usage Instructions:"
echo "1. This MCP server runs in stdio mode for MCP clients"
echo "2. Configure your MCP client to connect to this service"
echo "3. Available tools: crawl_google_docs, crawl_website, get_crawl_results"
echo ""
echo "🛠️  Available MCP Tools:"
echo "- crawl_google_docs: Crawl Google Docs and linked documents"
echo "- crawl_website: Crawl any website with smart content extraction"
echo "- get_crawl_results: Retrieve results from crawl operations"
echo ""

# --- Environment-specific notes ---
if [ "$ENVIRONMENT" = "stable" ]; then
    echo "🚨 Production Deployment Notes:"
    echo "- Monitor crawling resource usage"
    echo "- Set up proper rate limiting"
    echo "- Configure error monitoring"
    echo "- Set up log aggregation"
else
    echo "🛠️  Development Deployment Notes:"
    echo "- This is a development deployment"
    echo "- Lower resource limits applied"
    echo "- Suitable for testing and development"
fi

echo ""
echo "🎉 Web Crawler MCP Server is now running on Cloud Run!"