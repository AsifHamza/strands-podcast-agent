# Strands podcast agent on AWS Lambda

A TypeScript [Strands Agents](https://strandsagents.com/) agent that runs on AWS Lambda. You send it a podcast RSS feed. The agent picks an episode, downloads the audio to Amazon S3 and starts an Amazon Transcribe job. AWS Step Functions waits for the transcript, and a second agent summarises it. This is the full version of the sample in the Builder Center article "Running Strands Agents (TypeScript) on AWS Lambda".

> **Demonstration only. The API has no authentication.** Anyone who has the API URL can submit jobs. Each job downloads audio from a URL the caller chooses, runs Amazon Transcribe and calls Amazon Bedrock in your account, and you pay for all of it. API throttling (1 request per second per route by default) limits misuse but does not prevent it. Deploy into a non-production account, delete the stack when you have finished, and add authentication before you use this for anything else. Only transcribe podcasts you have the rights to.

## What it deploys

- `POST /jobs` (Submit Lambda): validates the request, writes a PENDING job to DynamoDB, starts the state machine and returns `jobId`.
- `GET /jobs/{id}` (Status Lambda): returns the job record.
- A Step Functions state machine: MarkRunning, RunAgent, a Wait and CheckTranscript loop on Transcribe, Summarise, MarkComplete. Every Task except MarkFailed catches errors and sends them to MarkFailed, which sets status FAILED with `errorInfo`. The wait loop gives up after 240 polls (2 hours) and marks the job FAILED.
- Agent Lambda: a Strands agent with three tools, `list_episodes`, `download_episode` and `start_transcription`.
- Summary Lambda: a Strands agent with no tools that summarises the transcript.
- An S3 bucket (objects and incomplete uploads expire) and a DynamoDB table (7-day TTL).

## Prerequisites

- Node.js 22 or later locally. The Lambda functions run on `nodejs26.x`.
- AWS SAM CLI 1.173.0 or later, the first release that supports `nodejs26.x`. Docker is not needed: the functions are bundled with esbuild.
- Amazon Bedrock access to the model. The default is Anthropic Claude Sonnet 4.6 through its global cross-Region inference profile, `global.anthropic.claude-sonnet-4-6`. Bedrock enables serverless models by default, but Anthropic models need a one-time use case form. Send one prompt to the model in the Bedrock console playground before you deploy, as a user with AWS Marketplace permissions. That submits the form if needed and completes the model's AWS Marketplace subscription, which the Lambda roles are not allowed to do.
- A Region where Amazon Transcribe and the model's global inference profile are both available.

## Deploy

```bash
npm install
npm run typecheck
npm test
npm run build        # sam build, with the project's esbuild on the PATH
sam deploy --guided
```

`npm run build` runs `sam build` through npm so that SAM finds the esbuild in `node_modules`. Plain `sam build` works too if esbuild is on your PATH.

Parameters:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `BedrockModel` | `anthropic.claude-sonnet-4-6` | Foundation model ID. The functions call `global.<BedrockModel>`, and the IAM policy allows only that profile. |
| `ApiRateLimit` | `1` | Steady-state requests per second on each API route. |
| `ApiBurstLimit` | `2` | Burst of requests on each API route. |
| `MaxAudioMegabytes` | `500` | Largest episode the agent downloads. Amazon Transcribe accepts files up to 2 GB. |

## Test

```bash
API=<ApiUrl output>
curl -s -X POST "$API/jobs" -H 'content-type: application/json' \
  -d '{"feedUrl":"https://<a feed you have rights to>","request":"Transcribe the latest episode"}'

curl -s "$API/jobs/<jobId>"   # PENDING -> RUNNING -> COMPLETE or FAILED
```

A COMPLETE job has `summary`, `truncated` (true if the transcript was cut to fit the model) and `transcriptKey`, the S3 key of the Transcribe output.

Test the failure path too:

- A feed URL that returns 404. The tool error goes back to the agent, the agent replies without starting a job, and the job goes FAILED with the agent's reply in `errorInfo`.
- An audio URL that is http, or that redirects to http. The download tool refuses it.
- An episode larger than `MaxAudioMegabytes`. The download stops and the job goes FAILED.

Run just the agent step locally, with your own AWS credentials:

```bash
AUDIO_BUCKET=<AudioBucketName output> FEED_URL=https://... npm run local
```

Set `MODEL_ID` to choose the model. Without it the SDK uses its default, `global.anthropic.claude-sonnet-4-6`.

## Limits

- Amazon Transcribe accepts media up to 2 GB and 28,800 seconds (8 hours) per job.
- The agent downloads at most `MaxAudioMegabytes` and gives up on a download after 8 minutes. It reads at most 5 MB of feed.
- The Summary Lambda sends at most 200,000 characters of transcript to the model (`MAX_TRANSCRIPT_CHARS`). For longer episodes, summarise chunks in a Map state.

## Before you build on this

- Add authentication to the API, for example IAM authorization on the HTTP API routes.
- Check audio hosts against an allow-list. The download tool fetches any https URL the model gives it, and podcast audio usually comes from a CDN on a different host to the feed.
- Add structured logs and traces, for example with Powertools for AWS Lambda (TypeScript), and enable logging on the state machine.

## Clean up

Empty the bucket first, because CloudFormation can't delete a bucket that still has objects:

```bash
aws s3 rm "s3://<AudioBucketName output>" --recursive
sam delete
```

## Security

See [CONTRIBUTING](CONTRIBUTING.md#security-issue-notifications) for more information.

## License

This library is licensed under the MIT-0 License. See the LICENSE file.
