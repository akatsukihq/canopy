"use client";

import { CopyButton, ResultView } from "@/components/ResultView";
import { ToolWorkspace, type WorkspaceProps } from "@/components/ToolWorkspace";
import {
  AlertBanner,
  CodeBlock,
  InlineCode,
  List,
  MetricCard,
  Muted,
  SectionHeading,
  StatusBadge,
  Strong,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@/components/ui/index.tsx";

export default function CidrCalculatorWorkspace(props: WorkspaceProps) {
  return (
    <ToolWorkspace
      {...props}
      renderResult={(result) => {
        if (result.render !== "key-value") {
          return <ResultView result={result} />;
        }

        return (
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
            {result.stats?.length ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {result.stats.map((stat) => (
                  <MetricCard key={stat.label} label={stat.label} value={stat.value} />
                ))}
              </div>
            ) : null}

            {result.verdict ? (
              <AlertBanner
                action={
                  <StatusBadge
                    variant={
                      result.verdict.level === "ok"
                        ? "success"
                        : result.verdict.level === "error"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {result.verdict.level === "ok" ? "Match" : result.verdict.level === "error" ? "Invalid" : "Outside"}
                  </StatusBadge>
                }
                title={result.verdict.label}
                variant={
                  result.verdict.level === "ok" ? "success" : result.verdict.level === "error" ? "error" : "warning"
                }
              >
                {result.verdict.detail}
              </AlertBanner>
            ) : null}

            {result.issues?.length ? (
              <AlertBanner title="Notes" variant="warning">
                <List className="list-disc space-y-1 pl-4">
                  {result.issues.map((issue, index) => (
                    <li key={`${index}-${issue.message}`}>{issue.message}</li>
                  ))}
                </List>
              </AlertBanner>
            ) : null}

            <section aria-label="Subnet breakdown" className="overflow-hidden rounded-xl border border-border bg-card">
              <dl className="divide-y divide-border">
                {result.entries.map((entry) => (
                  <div
                    className="grid grid-cols-[minmax(9rem,0.42fr)_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5"
                    key={entry.label}
                  >
                    <dt>
                      <Text>
                        <Strong>{entry.label}</Strong>
                      </Text>
                    </dt>
                    <dd className="min-w-0 break-all text-muted-foreground">
                      <InlineCode>{entry.value}</InlineCode>
                    </dd>
                    <CopyButton content={entry.value} iconOnly label={`Copy ${entry.label}`} />
                  </div>
                ))}
              </dl>
            </section>

            {result.sections?.map((section) => (
              <section aria-label={section.title} className="space-y-2.5" key={section.title}>
                <SectionHeading title={section.title} />
                {section.body.render === "code" ? (
                  <CodeBlock className="overflow-x-auto whitespace-pre rounded-xl border border-border bg-muted/40 p-4 text-xs leading-6">
                    {section.body.code}
                  </CodeBlock>
                ) : section.body.render === "table" ? (
                  <div className="space-y-2">
                    <div className="overflow-x-auto rounded-xl border border-border bg-card">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            {section.body.columns.map((column) => (
                              <TableHead className="whitespace-nowrap" key={column}>
                                {column}
                              </TableHead>
                            ))}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {section.body.rows.map((row, rowIndex) => (
                            <TableRow key={row[1] ?? rowIndex}>
                              {row.map((cell, cellIndex) => (
                                <TableCell className="whitespace-nowrap font-mono text-xs" key={cellIndex}>
                                  {cell}
                                </TableCell>
                              ))}
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    {section.body.truncated ? (
                      <Muted>
                        Showing the first 64 child subnets. Export JSON or adjust the split prefix for smaller ranges.
                      </Muted>
                    ) : null}
                  </div>
                ) : null}
              </section>
            ))}
          </div>
        );
      }}
    />
  );
}
