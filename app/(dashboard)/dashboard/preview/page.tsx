import type { Metadata } from "next";
import repositoryAnalysis from "@/data/h3-repository-analysis.json";
import { RepositoryCanvas } from "@/components/dashboard/repository-canvas";
import type { RepositoryParseResult } from "@/lib/parser/types";

export const metadata: Metadata = {
  title: "Repository map preview | Lino",
};

export default function RepositoryPreviewPage() {
  return (
    <RepositoryCanvas
      repositoryName="H3"
      result={repositoryAnalysis as RepositoryParseResult}
    />
  );
}
