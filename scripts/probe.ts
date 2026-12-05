import { providerSnapshotFetchers } from "../src/lib/providers";
import { ProviderError } from "../src/lib/providers/types";

async function main(): Promise<void> {
  const requested = process.argv.slice(2);
  const names =
    requested.length > 0 ? requested : Object.keys(providerSnapshotFetchers);

  for (const name of names) {
    const fetcher =
      providerSnapshotFetchers[
        name as keyof typeof providerSnapshotFetchers
      ];

    if (!fetcher) {
      console.error(
        JSON.stringify({
          provider: name,
          status: "error",
          message: "Provider not implemented",
        }),
      );
      process.exitCode = 1;
      continue;
    }

    try {
      const snapshots = await fetcher();
      console.log(JSON.stringify(snapshots, null, 2));
    } catch (error) {
      if (error instanceof ProviderError) {
        console.error(
          JSON.stringify({
            provider: name,
            status: error.status,
            message: error.message,
          }),
        );
      } else {
        console.error(
          JSON.stringify({
            provider: name,
            status: "error",
            message: "Unexpected error",
          }),
        );
      }

      process.exitCode = 1;
    }
  }
}

void main();
