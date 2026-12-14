"use client";

import {
  DIAGRAM_COLORS,
  type DiagramBorderStyle,
  type DiagramColorKey,
  type DiagramIconKey,
  type DiagramNodeKind,
} from "./model";

export interface PaletteItem {
  readonly id: string;
  readonly label: string;
  readonly kind: DiagramNodeKind;
  readonly nodeLabel: string;
  readonly subtitle?: string;
  readonly color: DiagramColorKey;
  readonly icon: DiagramIconKey;
  readonly borderStyle?: DiagramBorderStyle;
  readonly previewMode?: "shape" | "icon";
  readonly searchTerms?: string;
}

export type PaletteSectionId =
  "flowchart" | "architecture" | "data-ai" | "devops-security" | "uml-wireframes" | "containers-notes";

export interface PaletteSection {
  readonly id: PaletteSectionId;
  readonly title: string;
  readonly defaultOpen: boolean;
  readonly items: readonly PaletteItem[];
}

export const PALETTE_SECTIONS: readonly PaletteSection[] = [
  {
    id: "flowchart",
    title: "Flowchart",
    defaultOpen: true,
    items: [
      {
        id: "fc-process",
        label: "Process",
        kind: "process",
        nodeLabel: "Process Step",
        color: "cobalt",
        icon: "none",
        previewMode: "shape",
        searchTerms: "card step action rounded box",
      },
      {
        id: "fc-rectangle",
        label: "Rectangle",
        kind: "rectangle",
        nodeLabel: "Rectangle",
        color: "slate",
        icon: "none",
        previewMode: "shape",
        searchTerms: "box sharp classic square",
      },
      {
        id: "fc-decision",
        label: "Decision",
        kind: "decision",
        nodeLabel: "Condition?",
        color: "amber",
        icon: "none",
        previewMode: "shape",
        searchTerms: "diamond branch if else condition",
      },
      {
        id: "fc-start",
        label: "Start",
        kind: "terminator",
        nodeLabel: "Start",
        color: "emerald",
        icon: "none",
        previewMode: "shape",
        searchTerms: "terminator pill begin entry",
      },
      {
        id: "fc-end",
        label: "End",
        kind: "terminator",
        nodeLabel: "End",
        color: "rose",
        icon: "none",
        previewMode: "shape",
        searchTerms: "terminator pill finish exit stop",
      },
      {
        id: "fc-io",
        label: "Input / Out",
        kind: "parallelogram",
        nodeLabel: "Read Input",
        color: "indigo",
        icon: "none",
        previewMode: "shape",
        searchTerms: "parallelogram io data input output",
      },
      {
        id: "fc-delay",
        label: "Delay",
        kind: "delay",
        nodeLabel: "Wait 30s",
        color: "amber",
        icon: "none",
        previewMode: "shape",
        searchTerms: "timer sleep pause iso d-shape",
      },
      {
        id: "fc-manual-input",
        label: "Manual Input",
        kind: "manualInput",
        nodeLabel: "User Form",
        color: "cobalt",
        icon: "none",
        previewMode: "shape",
        searchTerms: "keyboard form entry trapezoid sloped",
      },
      {
        id: "fc-manual-op",
        label: "Manual Op",
        kind: "trapezoid",
        nodeLabel: "Manual Review",
        color: "violet",
        icon: "none",
        previewMode: "shape",
        searchTerms: "trapezoid manual operation step",
      },
      {
        id: "fc-document",
        label: "Document",
        kind: "document",
        nodeLabel: "Report PDF",
        color: "teal",
        icon: "none",
        previewMode: "shape",
        searchTerms: "file paper report wave",
      },
      {
        id: "fc-multi-doc",
        label: "Multi-Doc",
        kind: "multiDocument",
        nodeLabel: "Batch Logs",
        color: "teal",
        icon: "none",
        previewMode: "shape",
        searchTerms: "multiple documents stack reports logs",
      },
      {
        id: "fc-display",
        label: "Display",
        kind: "display",
        nodeLabel: "Status UI",
        color: "indigo",
        icon: "none",
        previewMode: "shape",
        searchTerms: "screen monitor output bullet",
      },
      {
        id: "fc-subroutine",
        label: "Subroutine",
        kind: "subroutine",
        nodeLabel: "Subprocess",
        color: "indigo",
        icon: "none",
        previewMode: "shape",
        searchTerms: "predefined process module function",
      },
      {
        id: "fc-hexagon",
        label: "Hexagon",
        kind: "hexagon",
        nodeLabel: "Prepare",
        color: "violet",
        icon: "none",
        previewMode: "shape",
        searchTerms: "preparation loop gateway hex",
      },
      {
        id: "fc-circle",
        label: "Circle",
        kind: "circle",
        nodeLabel: "Event",
        color: "cobalt",
        icon: "none",
        previewMode: "shape",
        searchTerms: "connector state node oval dot",
      },
      {
        id: "fc-triangle",
        label: "Triangle",
        kind: "triangle",
        nodeLabel: "Merge",
        color: "rose",
        icon: "none",
        previewMode: "shape",
        searchTerms: "warning merge gateway extract",
      },
      {
        id: "fc-card",
        label: "Config Card",
        kind: "card",
        nodeLabel: "Policy.yaml",
        subtitle: "Config manifest",
        color: "slate",
        icon: "file-code",
        previewMode: "shape",
        searchTerms: "chamfered policy manifest spec",
      },
      {
        id: "fc-star",
        label: "Milestone",
        kind: "star",
        nodeLabel: "Launch",
        color: "amber",
        icon: "none",
        previewMode: "shape",
        searchTerms: "star trigger highlight goal",
      },
    ],
  },
  {
    id: "architecture",
    title: "Architecture & Cloud",
    defaultOpen: true,
    items: [
      {
        id: "arch-web",
        label: "Web Client",
        kind: "cloud",
        nodeLabel: "Web Client",
        subtitle: "HTTPS · Browser",
        color: "indigo",
        icon: "globe",
        previewMode: "icon",
        searchTerms: "frontend spa react browser client",
      },
      {
        id: "arch-mobile",
        label: "Mobile App",
        kind: "process",
        nodeLabel: "Mobile App",
        subtitle: "iOS · Android",
        color: "indigo",
        icon: "smartphone",
        previewMode: "icon",
        searchTerms: "phone app native client",
      },
      {
        id: "arch-gateway",
        label: "API Gateway",
        kind: "process",
        nodeLabel: "API Gateway",
        subtitle: "Rate limit · Routing",
        color: "cobalt",
        icon: "shield",
        previewMode: "icon",
        searchTerms: "rest graphql routing kong gateway",
      },
      {
        id: "arch-service",
        label: "Microservice",
        kind: "process",
        nodeLabel: "Core Service",
        subtitle: "REST / gRPC",
        color: "violet",
        icon: "server",
        previewMode: "icon",
        searchTerms: "backend api container pod server",
      },
      {
        id: "arch-fn",
        label: "Serverless Fn",
        kind: "process",
        nodeLabel: "Serverless Fn",
        subtitle: "Event-driven · Edge",
        color: "violet",
        icon: "zap",
        previewMode: "icon",
        searchTerms: "lambda worker function cloudflare",
      },
      {
        id: "arch-auth",
        label: "Auth Service",
        kind: "process",
        nodeLabel: "Auth Service",
        subtitle: "OAuth 2.0 · JWT",
        color: "teal",
        icon: "lock",
        previewMode: "icon",
        searchTerms: "iam identity sso rbac security login",
      },
      {
        id: "arch-lb",
        label: "Load Balancer",
        kind: "hexagon",
        nodeLabel: "Load Balancer",
        subtitle: "L7 · Health check",
        color: "cobalt",
        icon: "network",
        previewMode: "icon",
        searchTerms: "alb nlb nginx proxy ingress",
      },
      {
        id: "arch-cdn",
        label: "CDN / Edge",
        kind: "cloud",
        nodeLabel: "CDN / Edge",
        subtitle: "Edge Cache · TLS",
        color: "teal",
        icon: "globe",
        previewMode: "icon",
        searchTerms: "cloudflare fastly cloudfront edge",
      },
      {
        id: "arch-postgres",
        label: "PostgreSQL DB",
        kind: "database",
        nodeLabel: "PostgreSQL",
        subtitle: "Primary + Replica",
        color: "emerald",
        icon: "database",
        previewMode: "icon",
        searchTerms: "sql relational rds db postgres",
      },
      {
        id: "arch-redis",
        label: "Redis Cache",
        kind: "database",
        nodeLabel: "Redis Cache",
        subtitle: "In-memory · TTL",
        color: "rose",
        icon: "flame",
        previewMode: "icon",
        searchTerms: "cache kv memcached memory",
      },
      {
        id: "arch-storage",
        label: "Object Storage",
        kind: "database",
        nodeLabel: "Object Storage",
        subtitle: "S3 / R2 Blobs",
        color: "slate",
        icon: "hard-drive",
        previewMode: "icon",
        searchTerms: "bucket s3 r2 gcs files media",
      },
      {
        id: "arch-queue",
        label: "Event Queue",
        kind: "process",
        nodeLabel: "Event Queue",
        subtitle: "Async · Retries",
        color: "amber",
        icon: "workflow",
        previewMode: "icon",
        searchTerms: "kafka sqs rabbitmq pubsub broker",
      },
      {
        id: "arch-webhook",
        label: "Webhook",
        kind: "cloud",
        nodeLabel: "Webhook API",
        subtitle: "3rd-Party Events",
        color: "amber",
        icon: "webhook",
        previewMode: "icon",
        searchTerms: "stripe external integration callback",
      },
      {
        id: "arch-region",
        label: "Cloud Region",
        kind: "group",
        nodeLabel: "Cloud Region · us-east-1",
        color: "cobalt",
        icon: "cloud",
        borderStyle: "dashed",
        previewMode: "icon",
        searchTerms: "aws gcp azure vpc availability zone",
      },
    ],
  },
  {
    id: "data-ai",
    title: "Data & AI / ML",
    defaultOpen: false,
    items: [
      {
        id: "ai-llm",
        label: "LLM / Model",
        kind: "process",
        nodeLabel: "LLM Model",
        subtitle: "Inference · Streaming",
        color: "violet",
        icon: "sparkles",
        previewMode: "icon",
        searchTerms: "gpt claude gemini foundation ai model",
      },
      {
        id: "ai-agent",
        label: "AI Agent",
        kind: "process",
        nodeLabel: "AI Agent",
        subtitle: "Tools · Memory",
        color: "indigo",
        icon: "brain",
        previewMode: "icon",
        searchTerms: "autonomous reasoning planner orchestrator",
      },
      {
        id: "ai-vector-db",
        label: "Vector DB",
        kind: "database",
        nodeLabel: "Vector DB",
        subtitle: "HNSW · Embeddings",
        color: "emerald",
        icon: "database",
        previewMode: "icon",
        searchTerms: "pgvector pinecone qdrant milvus",
      },
      {
        id: "ai-rag",
        label: "RAG Pipeline",
        kind: "process",
        nodeLabel: "RAG Retriever",
        subtitle: "Chunk · Rerank",
        color: "teal",
        icon: "workflow",
        previewMode: "icon",
        searchTerms: "retrieval augmented generation context",
      },
      {
        id: "ai-embeddings",
        label: "Embeddings",
        kind: "process",
        nodeLabel: "Embeddings",
        subtitle: "Vector encoder",
        color: "cobalt",
        icon: "cpu",
        previewMode: "icon",
        searchTerms: "tokens vectors encoder model",
      },
      {
        id: "data-warehouse",
        label: "Data Warehouse",
        kind: "database",
        nodeLabel: "Data Warehouse",
        subtitle: "Columnar · SQL",
        color: "cobalt",
        icon: "layers",
        previewMode: "icon",
        searchTerms: "bigquery snowflake redshift clickhouse",
      },
      {
        id: "data-lake",
        label: "Data Lake",
        kind: "database",
        nodeLabel: "Data Lake",
        subtitle: "Parquet · Iceberg",
        color: "teal",
        icon: "folder",
        previewMode: "icon",
        searchTerms: "raw storage delta lakehouse",
      },
      {
        id: "data-etl",
        label: "ETL Pipeline",
        kind: "subroutine",
        nodeLabel: "ETL Transform",
        subtitle: "Extract · Clean · Load",
        color: "amber",
        icon: "workflow",
        previewMode: "icon",
        searchTerms: "dbt airflow spark ingestion batch",
      },
      {
        id: "data-search",
        label: "Search Engine",
        kind: "process",
        nodeLabel: "Search Index",
        subtitle: "Full-text · Facets",
        color: "indigo",
        icon: "search",
        previewMode: "icon",
        searchTerms: "elasticsearch algolia meilisearch typesense",
      },
      {
        id: "data-bi",
        label: "Analytics / BI",
        kind: "display",
        nodeLabel: "BI Dashboard",
        subtitle: "KPIs · Cohorts",
        color: "emerald",
        icon: "bar-chart",
        previewMode: "icon",
        searchTerms: "charts metrics reporting tableau looker",
      },
    ],
  },
  {
    id: "devops-security",
    title: "DevOps & Security",
    defaultOpen: false,
    items: [
      {
        id: "ops-k8s",
        label: "K8s Cluster",
        kind: "group",
        nodeLabel: "Kubernetes Cluster",
        color: "cobalt",
        icon: "layers",
        borderStyle: "dashed",
        previewMode: "icon",
        searchTerms: "kubernetes pods namespace cluster",
      },
      {
        id: "ops-docker",
        label: "Container",
        kind: "process",
        nodeLabel: "Docker Container",
        subtitle: "OCI Image · Runtime",
        color: "cobalt",
        icon: "container",
        previewMode: "icon",
        searchTerms: "docker pod image microservice",
      },
      {
        id: "ops-cicd",
        label: "CI/CD Pipeline",
        kind: "process",
        nodeLabel: "CI/CD Runner",
        subtitle: "Build · Test · Deploy",
        color: "indigo",
        icon: "terminal",
        previewMode: "icon",
        searchTerms: "github actions gitlab deploy build",
      },
      {
        id: "ops-git",
        label: "Git Repo",
        kind: "card",
        nodeLabel: "Git Repository",
        subtitle: "main · PR checks",
        color: "slate",
        icon: "git-branch",
        previewMode: "icon",
        searchTerms: "github source code branch commit",
      },
      {
        id: "sec-waf",
        label: "WAF / Firewall",
        kind: "hexagon",
        nodeLabel: "WAF / Firewall",
        subtitle: "DDoS · IP rules",
        color: "rose",
        icon: "shield-alert",
        previewMode: "icon",
        searchTerms: "security edge firewall block rules",
      },
      {
        id: "sec-vault",
        label: "Secrets Vault",
        kind: "database",
        nodeLabel: "Secrets Vault",
        subtitle: "KMS · Key rotation",
        color: "amber",
        icon: "key",
        previewMode: "icon",
        searchTerms: "kms hashicorp vault env credentials",
      },
      {
        id: "ops-metrics",
        label: "Observability",
        kind: "process",
        nodeLabel: "Observability",
        subtitle: "Metrics · Traces",
        color: "emerald",
        icon: "activity",
        previewMode: "icon",
        searchTerms: "prometheus grafana datadog otel",
      },
      {
        id: "ops-logs",
        label: "Log Aggregator",
        kind: "multiDocument",
        nodeLabel: "Log Pipeline",
        subtitle: "Structured JSON",
        color: "slate",
        icon: "file-code",
        previewMode: "icon",
        searchTerms: "loki splunk cloudwatch audit logs",
      },
      {
        id: "ops-cron",
        label: "Cron Scheduler",
        kind: "delay",
        nodeLabel: "Cron Job",
        subtitle: "0 */6 * * *",
        color: "violet",
        icon: "clock",
        previewMode: "icon",
        searchTerms: "schedule timer batch periodic",
      },
      {
        id: "ops-notify",
        label: "Notifications",
        kind: "process",
        nodeLabel: "Notification Svc",
        subtitle: "Email · Slack · Push",
        color: "rose",
        icon: "bell",
        previewMode: "icon",
        searchTerms: "alerts pagerduty webhook email sms",
      },
    ],
  },
  {
    id: "uml-wireframes",
    title: "UML, DB & Wireframes",
    defaultOpen: false,
    items: [
      {
        id: "uml-table",
        label: "DB Table",
        kind: "entity",
        nodeLabel: "users",
        subtitle: "id: uuid PK\nemail: text UNIQUE\ncreated_at: timestamptz",
        color: "cobalt",
        icon: "database",
        previewMode: "shape",
        searchTerms: "erd schema sql entity model columns",
      },
      {
        id: "uml-class",
        label: "Class Box",
        kind: "entity",
        nodeLabel: "OrderService",
        subtitle: "+ createOrder()\n+ capturePayment()\n- validateStock()",
        color: "indigo",
        icon: "blocks",
        previewMode: "shape",
        searchTerms: "uml class methods properties oop",
      },
      {
        id: "uml-interface",
        label: "Interface",
        kind: "entity",
        nodeLabel: "«interface» Mailer",
        subtitle: "+ send(to, subject)\n+ verifyDomain()",
        color: "teal",
        icon: "file-code",
        borderStyle: "dashed",
        previewMode: "shape",
        searchTerms: "uml contract protocol type",
      },
      {
        id: "uml-component",
        label: "Component",
        kind: "subroutine",
        nodeLabel: "Payment Module",
        subtitle: "«component»",
        color: "violet",
        icon: "blocks",
        previewMode: "icon",
        searchTerms: "uml module subsystem library",
      },
      {
        id: "uml-actor",
        label: "Actor / User",
        kind: "actor",
        nodeLabel: "Customer",
        color: "indigo",
        icon: "none",
        previewMode: "shape",
        searchTerms: "person human role use case",
      },
      {
        id: "wf-browser",
        label: "Browser Frame",
        kind: "browser",
        nodeLabel: "Dashboard View",
        subtitle: "https://app.example.com/overview",
        color: "slate",
        icon: "none",
        previewMode: "shape",
        searchTerms: "web page window mockup wireframe ui",
      },
      {
        id: "wf-mobile",
        label: "Mobile Screen",
        kind: "mobile",
        nodeLabel: "Checkout Screen",
        subtitle: "iOS / Android",
        color: "slate",
        icon: "none",
        previewMode: "shape",
        searchTerms: "phone app mockup wireframe ui",
      },
      {
        id: "uml-api-spec",
        label: "API Spec",
        kind: "card",
        nodeLabel: "POST /v1/orders",
        subtitle: "201 Created · JSON",
        color: "emerald",
        icon: "file-code",
        previewMode: "shape",
        searchTerms: "openapi endpoint rest schema contract",
      },
      {
        id: "uml-package",
        label: "Package",
        kind: "group",
        nodeLabel: "pkg: billing",
        color: "violet",
        icon: "folder",
        borderStyle: "dashed",
        previewMode: "icon",
        searchTerms: "namespace module boundary uml",
      },
      {
        id: "uml-state",
        label: "State",
        kind: "terminator",
        nodeLabel: "Pending Review",
        color: "amber",
        icon: "none",
        previewMode: "shape",
        searchTerms: "state machine status lifecycle",
      },
    ],
  },
  {
    id: "containers-notes",
    title: "Containers & Notes",
    defaultOpen: false,
    items: [
      {
        id: "cn-group",
        label: "Group Zone",
        kind: "group",
        nodeLabel: "Service Boundary",
        color: "slate",
        icon: "layers",
        borderStyle: "dashed",
        previewMode: "shape",
        searchTerms: "vpc cluster frame container box",
      },
      {
        id: "cn-swimlane",
        label: "Swimlane",
        kind: "swimlane",
        nodeLabel: "Backend Team",
        color: "cobalt",
        icon: "layers",
        previewMode: "shape",
        searchTerms: "lane team department phase row",
      },
      {
        id: "cn-callout",
        label: "Callout",
        kind: "callout",
        nodeLabel: "Explain this handoff or edge case…",
        color: "indigo",
        icon: "none",
        previewMode: "shape",
        searchTerms: "speech bubble comment review note",
      },
      {
        id: "cn-note-amber",
        label: "Sticky (Amber)",
        kind: "note",
        nodeLabel: "Add architectural note…",
        color: "amber",
        icon: "none",
        previewMode: "shape",
        searchTerms: "sticky yellow memo annotation",
      },
      {
        id: "cn-note-blue",
        label: "Sticky (Blue)",
        kind: "note",
        nodeLabel: "Design decision or link…",
        color: "cobalt",
        icon: "none",
        previewMode: "shape",
        searchTerms: "sticky blue info memo",
      },
      {
        id: "cn-checklist",
        label: "Checklist",
        kind: "checklist",
        nodeLabel: "Launch Runbook",
        subtitle: "[x] Run DB migrations\n[x] Verify health checks\n[ ] Enable 10% canary",
        color: "emerald",
        icon: "none",
        previewMode: "shape",
        searchTerms: "tasks todo runbook checklist steps",
      },
      {
        id: "cn-code",
        label: "Code Snippet",
        kind: "codeBlock",
        nodeLabel: "payload.json",
        subtitle: '{\n  "event": "order.paid",\n  "amount": 4900\n}',
        color: "slate",
        icon: "file-code",
        previewMode: "shape",
        searchTerms: "json sql code snippet terminal",
      },
      {
        id: "cn-text",
        label: "Text Label",
        kind: "text",
        nodeLabel: "Section Heading",
        color: "slate",
        icon: "none",
        previewMode: "shape",
        searchTerms: "typography title caption heading",
      },
    ],
  },
];

export const SHAPE_OPTIONS: readonly { value: DiagramNodeKind; label: string }[] = [
  { value: "process", label: "Process Card" },
  { value: "rectangle", label: "Classic Rectangle" },
  { value: "decision", label: "Decision Diamond" },
  { value: "terminator", label: "Start / End Pill" },
  { value: "parallelogram", label: "Input / Output" },
  { value: "delay", label: "Delay (ISO D-Shape)" },
  { value: "manualInput", label: "Manual Input" },
  { value: "trapezoid", label: "Manual Operation" },
  { value: "database", label: "Database Cylinder" },
  { value: "document", label: "Document" },
  { value: "multiDocument", label: "Multi-Document" },
  { value: "display", label: "Display / Output" },
  { value: "hexagon", label: "Hexagon" },
  { value: "circle", label: "Circle / Event" },
  { value: "triangle", label: "Triangle" },
  { value: "subroutine", label: "Subroutine" },
  { value: "card", label: "Config / Spec Card" },
  { value: "star", label: "Milestone Star" },
  { value: "cloud", label: "Cloud / External" },
  { value: "entity", label: "Entity / Table" },
  { value: "actor", label: "Actor / User" },
  { value: "browser", label: "Browser Frame" },
  { value: "mobile", label: "Mobile Frame" },
  { value: "codeBlock", label: "Code Snippet" },
  { value: "checklist", label: "Checklist Card" },
  { value: "group", label: "Group Zone" },
  { value: "swimlane", label: "Swimlane" },
  { value: "callout", label: "Callout Bubble" },
  { value: "note", label: "Sticky Note" },
  { value: "text", label: "Text Label" },
];

export function ShapePreviewBadge({ kind, color }: { kind: DiagramNodeKind; color: DiagramColorKey }) {
  const accent = DIAGRAM_COLORS[color]?.accent ?? "#2563eb";
  const tint = DIAGRAM_COLORS[color]?.iconBg ?? "#eff6ff";
  const noteFill = DIAGRAM_COLORS[color]?.noteFill ?? "#fef3c7";

  switch (kind) {
    case "rectangle":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="16" rx="2" stroke={accent} strokeWidth="1.5" width="28" x="4" y="4" />
        </svg>
      );
    case "decision":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill={tint}
            points="18,2 33,12 18,22 3,12"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "parallelogram":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill="#ffffff"
            points="9,4 33,4 27,20 3,20"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "delay":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M5 4 L23 4 A8 8 0 0 1 23 20 L5 20 Z"
            fill="#ffffff"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "manualInput":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill="#ffffff"
            points="4,8 32,4 32,20 4,20"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "trapezoid":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill="#ffffff"
            points="3,4 33,4 28,20 8,20"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "database":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path d="M7 6.5 L7 18 A11 3.2 0 0 0 29 18 L29 6.5 Z" fill="#ffffff" stroke={accent} strokeWidth="1.4" />
          <ellipse cx="18" cy="6.5" fill={tint} rx="11" ry="3.2" stroke={accent} strokeWidth="1.4" />
        </svg>
      );
    case "document":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M6 4 Q6 3 7 3 L29 3 Q30 3 30 4 L30 18 C23 14.5 13 22 6 19 Z"
            fill="#ffffff"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.4"
          />
        </svg>
      );
    case "multiDocument":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M10 6 L10 3 L32 3 L32 16 L29 16"
            fill={tint}
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
          <path
            d="M5 7 Q5 6 6 6 L28 6 Q29 6 29 7 L29 19 C22 16 12 22.5 5 19.5 Z"
            fill="#ffffff"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.4"
          />
        </svg>
      );
    case "display":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M10 4 L27 4 Q33 4 33 12 Q33 20 27 20 L10 20 L4 12 Z"
            fill="#ffffff"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "hexagon":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill="#ffffff"
            points="10,4 26,4 33,12 26,20 10,20 3,12"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "circle":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <circle cx="18" cy="12" fill={tint} r="8.5" stroke={accent} strokeWidth="1.5" />
        </svg>
      );
    case "triangle":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon fill={tint} points="18,3 31,20 5,20" stroke={accent} strokeLinejoin="round" strokeWidth="1.5" />
        </svg>
      );
    case "star":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <polygon
            fill={tint}
            points="18,2.5 21,9 28,9.8 23,14.5 24.3,21.5 18,18 11.7,21.5 13,14.5 8,9.8 15,9"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.4"
          />
        </svg>
      );
    case "card":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M5 4 L25 4 L31 10 L31 20 L5 20 Z"
            fill="#ffffff"
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.4"
          />
          <path d="M25 4 L25 10 L31 10" fill={tint} stroke={accent} strokeLinejoin="round" strokeWidth="1.2" />
        </svg>
      );
    case "subroutine":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="16" rx="3" stroke={accent} strokeWidth="1.5" width="28" x="4" y="4" />
          <line stroke={accent} strokeWidth="1.3" x1="9" x2="9" y1="4" y2="20" />
          <line stroke={accent} strokeWidth="1.3" x1="27" x2="27" y1="4" y2="20" />
        </svg>
      );
    case "cloud":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M11 19 C7 19 5.5 16.5 6 14 C6.5 12 8.2 10.8 10.5 11 C11.4 8 14.2 6.2 17.5 6.8 C20 7.2 21.8 8.7 22.8 10.5 C24.3 9.5 26.5 9.4 28.4 10.4 C30.5 11.5 31.4 13.5 31 15.5 C32.3 16.2 32.8 17.8 31.7 18.8 C31 19.4 29.6 19.6 27.5 19.6 L11 19.6 Z"
            fill="#ffffff"
            stroke={accent}
            strokeWidth="1.4"
          />
        </svg>
      );
    case "terminator":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill={tint} height="13" rx="6.5" stroke={accent} strokeWidth="1.5" width="28" x="4" y="5.5" />
        </svg>
      );
    case "group":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect
            fill="#f8fafc"
            height="16"
            rx="4"
            stroke={accent}
            strokeDasharray="3 2"
            strokeWidth="1.4"
            width="28"
            x="4"
            y="4"
          />
        </svg>
      );
    case "swimlane":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#f8fafc" height="17" rx="3" stroke={accent} strokeWidth="1.4" width="28" x="4" y="3.5" />
          <path d="M4 9 H32" stroke={accent} strokeWidth="1.3" />
          <rect fill={tint} height="5" rx="1" width="26.5" x="4.8" y="4" />
        </svg>
      );
    case "callout":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path
            d="M7 3 L29 3 Q32 3 32 6 L32 14 Q32 17 29 17 L14 17 L9 21 L10 17 L7 17 Q4 17 4 14 L4 6 Q4 3 7 3 Z"
            fill={noteFill}
            stroke={accent}
            strokeLinejoin="round"
            strokeWidth="1.4"
          />
        </svg>
      );
    case "browser":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="17" rx="3" stroke={accent} strokeWidth="1.4" width="28" x="4" y="3.5" />
          <path d="M4 9 H32" stroke={accent} strokeWidth="1.2" />
          <circle cx="7.5" cy="6.3" fill="#94a3b8" r="1" />
          <circle cx="10.5" cy="6.3" fill="#94a3b8" r="1" />
          <circle cx="13.5" cy="6.3" fill="#94a3b8" r="1" />
        </svg>
      );
    case "mobile":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="19" rx="4" stroke={accent} strokeWidth="1.5" width="14" x="11" y="2.5" />
          <path d="M16 5.5 H20 M15.5 19 H20.5" stroke="#94a3b8" strokeLinecap="round" strokeWidth="1.3" />
        </svg>
      );
    case "codeBlock":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#f8fafc" height="17" rx="3" stroke={accent} strokeWidth="1.4" width="28" x="4" y="3.5" />
          <path d="M4 8.5 H32" stroke={accent} strokeWidth="1.2" />
          <path
            d="M13 13 L10 15.5 L13 18 M23 13 L26 15.5 L23 18 M19.5 12.2 L16.5 18.8"
            stroke="#475569"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.3"
          />
        </svg>
      );
    case "checklist":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="18" rx="3" stroke={accent} strokeWidth="1.4" width="26" x="5" y="3" />
          <path d="M5 8.5 H31" stroke={accent} strokeWidth="1.2" />
          <rect fill={accent} height="3" rx="0.8" width="3" x="9" y="11" />
          <path d="M14.5 12.5 H26 M14.5 17 H24" stroke="#64748b" strokeLinecap="round" strokeWidth="1.3" />
          <rect fill="#ffffff" height="3" rx="0.8" stroke="#94a3b8" strokeWidth="1" width="3" x="9" y="15.5" />
        </svg>
      );
    case "entity":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="18" rx="3" stroke={accent} strokeWidth="1.4" width="26" x="5" y="3" />
          <path d="M5 9 H31" stroke={accent} strokeWidth="1.3" />
          <path d="M9 13 H22 M9 16.5 H26" stroke="#94a3b8" strokeLinecap="round" strokeWidth="1.3" />
        </svg>
      );
    case "actor":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <circle cx="18" cy="7.5" fill={tint} r="4" stroke={accent} strokeWidth="1.4" />
          <path d="M10.5 21 C10.5 14.5 25.5 14.5 25.5 21 Z" fill="#ffffff" stroke={accent} strokeWidth="1.4" />
        </svg>
      );
    case "note":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path d="M8 3 L24 3 L28 7 L28 21 L8 21 Z" fill={noteFill} stroke={accent} strokeWidth="1.3" />
          <path d="M24 3 L24 7 L28 7" fill="none" stroke={accent} strokeWidth="1.2" />
        </svg>
      );
    case "text":
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <path d="M10 6 H26 M18 6 V19 M14.5 19 H21.5" stroke="#334155" strokeLinecap="round" strokeWidth="1.8" />
        </svg>
      );
    default:
      return (
        <svg aria-hidden="true" className="h-6 w-9 shrink-0" viewBox="0 0 36 24">
          <rect fill="#ffffff" height="16" rx="4.5" stroke={accent} strokeWidth="1.5" width="28" x="4" y="4" />
        </svg>
      );
  }
}
