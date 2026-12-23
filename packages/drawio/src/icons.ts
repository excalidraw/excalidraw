import { LUCIDE_ICONS, type LucideIconName } from "./lucide-icons";

/**
 * Keywords in a draw.io icon's name (`mxgraph.aws4.dynamodb`,
 * `img/lib/azure2/compute/Function_Apps.svg`) → the Lucide icon that stands
 * for it. First match wins, so the specific entries come before the general.
 * draw.io's own icon art is never used (see the licence note in the plan).
 */
const KEYWORDS: [RegExp, LucideIconName][] = [
  [/\b(step functions|logic apps?)\b/, "workflow"],
  [/\b(web ?apps?|app services?)\b/, "app-window"],
  [/\bmonitor screens?\b/, "laptop"],
  [
    /\b(lambda|functions?|function apps?|cloud functions?|serverless)\b/,
    "square-function",
  ],
  [
    /\b(dynamo ?db|rds|aurora|sql|database|db|cosmos ?db|redshift|simple ?db|bigtable|spanner|firestore|postgres|mysql|mongo|cassandra|data ?server)\b/,
    "database",
  ],
  [/\b(cache|redis|elasticache|memcache|memorystore)\b/, "zap"],
  [
    /\b(s3|bucket|blob|storage|glacier|efs|ebs|disk|volume|snapshot|backup|archive)\b/,
    "hard-drive",
  ],
  [
    /\b(queue|sqs|service bus|pub ?sub|kafka|event ?hubs?|kinesis|stream|mq)\b/,
    "list",
  ],
  [/\b(sns|notification|notifications|alert|alarm)\b/, "bell"],
  [/\b(ses|email|mail|smtp)\b/, "mail"],
  [/\b(message|messages|chat)\b/, "message-square"],
  [/\b(api gateway|gateway|api management|endpoint)\b/, "network"],
  [/\b(load ?balanc\w*|elb|alb|nlb|traffic manager|front ?doors?)\b/, "split"],
  [/\b(cloudfront|cdn|dns|route ?53|internet|globe|web|domain)\b/, "globe"],
  [
    /\b(vpc|virtual network|vnet|subnet|network|nat|vpn|direct connect|express route|peering)\b/,
    "network",
  ],
  [/\b(router|switch|firewall appliance)\b/, "router"],
  [
    /\b(waf|firewall|shield|guard ?duty|security|defender|sentinel)\b/,
    "shield",
  ],
  [
    /\b(iam|identity|cognito|active directory|entra|auth\w*|sso|certificate|acm)\b/,
    "shield-check",
  ],
  [/\b(kms|key vault|keys?|secrets?|secret manager)\b/, "key-round"],
  [/\b(lock|encryption|private)\b/, "lock"],
  [/\b(kubernetes|k8s|eks|aks|gke|pod|cluster)\b/, "boxes"],
  [/\b(container|docker|ecs|fargate|ecr|registry)\b/, "container"],
  [
    /\b(ec2|vm|virtual machines?|instance|compute|server|app server|application server|host)\b/,
    "server",
  ],
  [
    /\b(app service|app services|web app|webapp|beanstalk|app engine|application)\b/,
    "app-window",
  ],
  [
    /\b(step functions|logic apps?|workflow|orchestrat\w*|pipeline|data factory|glue)\b/,
    "workflow",
  ],
  [/\b(scheduler|cron|eventbridge|events?)\b/, "calendar-clock"],
  [
    /\b(monitor\w*|cloudwatch|insights|log\w*|metrics?|observability|x ?ray)\b/,
    "activity",
  ],
  [
    /\b(analytics|athena|bi|quicksight|dashboard|reports?|chart)\b/,
    "chart-bar",
  ],
  [
    /\b(machine learning|ml|sagemaker|ai|cognitive|openai|bedrock|vertex|rekognition|comprehend)\b/,
    "brain",
  ],
  [/\b(bot|lex|assistant)\b/, "bot"],
  [
    /\b(code ?commit|code ?build|code ?deploy|devops|git\w*|repo\w*)\b/,
    "git-branch",
  ],
  [/\b(code|function code|script)\b/, "code"],
  [/\b(users?|people|customers?|actor|person|clients?)\b/, "users"],
  [/\b(mobile|phone|smartphone|device)\b/, "smartphone"],
  [/\b(laptop|desktop|workstation|pc|computer|monitor screen)\b/, "laptop"],
  [
    /\b(data ?center|datacenter|on.?prem\w*|corporate|office|building)\b/,
    "building",
  ],
  [/\b(warehouse|lake|data lake)\b/, "warehouse"],
  [/\b(document|file|files|docs?)\b/, "file-text"],
  [/\b(folder|directory)\b/, "folder"],
  [/\b(search|elasticsearch|opensearch|kendra)\b/, "search"],
  [/\b(payment|billing|card)\b/, "credit-card"],
  [/\b(cart|shop|store|marketplace)\b/, "shopping-cart"],
  [/\b(iot|sensor|satellite|radio)\b/, "radio-tower"],
  [/\b(wifi|wireless)\b/, "wifi"],
  [/\b(cpu|processor|chip|gpu)\b/, "cpu"],
  [/\b(table|tables)\b/, "table"],
  [/\b(package|artifact)\b/, "package"],
  [
    /\b(config\w*|settings?|gears?|cogs?|parameter store|systems manager)\b/,
    "cog",
  ],
  [/\b(cloud|region|availability zone|account)\b/, "cloud"],
  [
    /\b(layers?|tier|resource groups?|subscriptions?|management groups?)\b/,
    "layers",
  ],
  [/\b(timer|clock|delay)\b/, "timer"],
  [/\b(inbox)\b/, "inbox"],
  [/\b(send)\b/, "send"],
  [/\b(box)\b/, "box"],
];

/** `mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.dynamodb` → `dynamodb`;
 * `img/lib/azure2/compute/Function_Apps.svg` → `Function_Apps`. */
export const iconNameOf = (shapeOrPath: string) => {
  const last = shapeOrPath.split(/[/.]/).filter(Boolean);
  const name = /\.(svg|png|jpe?g|gif)$/i.test(shapeOrPath)
    ? last[last.length - 2]
    : last[last.length - 1];
  return name ?? shapeOrPath;
};

/** `simpleDb2` / `Function_Apps` / `elastic-load-balancing` → `simple db 2` … */
export const iconWords = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .toLowerCase()
    .trim();

/** A readable title for a placeholder: `Function_Apps` → `Function Apps`. */
export const iconTitle = (name: string) =>
  iconWords(name)
    .replace(/\b\d+\b/g, "")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const lucideIconFor = (name: string): LucideIconName | null => {
  const words = iconWords(name);
  return KEYWORDS.find(([pattern]) => pattern.test(words))?.[1] ?? null;
};

/** A standalone Lucide SVG in one stroke colour, as a data URL. */
export const lucideSvgDataUrl = (icon: LucideIconName, color: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${LUCIDE_ICONS[icon]}</svg>`;
  return `data:image/svg+xml;base64,${toBase64(svg)}`;
};

const toBase64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};
