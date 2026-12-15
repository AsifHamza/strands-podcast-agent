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
- Amazon Bedrock access to the model. The default is Anthropic Claude Sonnet 4.6 through its global cross-Region inference profile, `global.anthropic.claude-sonnet-4-6`. If the model is already in use in your account, there is nothing to do. If it has never been used there, send one prompt to it in the Bedrock console playground first, as a user with AWS Marketplace permissions. That completes Anthropic's one-time use case form and the model's AWS Marketplace subscription, which the Lambda roles are not allowed to do. Without it, the first job fails with an `AccessDeniedException` that mentions `aws-marketplace` in its `errorInfo`.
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

Answers for the `sam deploy --guided` prompts:

- **Stack name:** for example `strands-podcast-agent`.
- **AWS Region:** one where Amazon Transcribe and the model's global inference profile are both available, for example `us-east-1` or `us-west-2`.
- **Parameters:** press Enter to keep the defaults in the table below.
- **"SubmitFunction has no authentication. Is this okay?"** and the same question for StatusFunction: answer `y`. The deploy stops if you answer no.
- **Allow SAM CLI IAM role creation:** `Y`.
- **Save arguments to configuration file:** `Y`. Later deploys are then just `sam deploy`. The file, `samconfig.toml`, is git-ignored.

When the deploy finishes, list the outputs. The examples below use `ApiUrl` and `AudioBucketName`.

```bash
sam list stack-outputs --stack-name strands-podcast-agent
```

Parameters:

| Parameter | Default | Meaning |
| --- | --- | --- |
| `BedrockModel` | `anthropic.claude-sonnet-4-6` | Foundation model ID. The functions call `global.<BedrockModel>`, and the IAM policy allows only that profile. |
| `ApiRateLimit` | `1` | Steady-state requests per second on each API route. |
| `ApiBurstLimit` | `2` | Burst of requests on each API route. |
| `MaxAudioMegabytes` | `500` | Largest episode the agent downloads. Amazon Transcribe accepts files up to 2 GB. |

## Test

Use a short episode: Transcribe charges by the minute of audio.

```bash
API=<ApiUrl output>
curl -s -X POST "$API/jobs" -H 'content-type: application/json' \
  -d '{"feedUrl":"https://<a feed you have rights to>","request":"Transcribe the latest episode"}'
# {"jobId":"...","status":"PENDING"}

JOB=<jobId>
while true; do curl -s "$API/jobs/$JOB"; echo; sleep 30; done   # Ctrl-C to stop
```

The status goes PENDING, RUNNING, then COMPLETE or FAILED. A short episode takes a few minutes. A COMPLETE job has `summary`, `truncated` (true if the transcript was cut to fit the model) and `transcriptKey`, the S3 key of the Transcribe output. To read the transcript (needs `jq`):

```bash
aws s3 cp "s3://<AudioBucketName output>/transcripts/$JOB.json" - | jq -r '.results.transcripts[0].transcript' | head
```

Each job is a Step Functions execution named after its `jobId`. The execution graph in the Step Functions console is the quickest way to see where a job stopped.

### Failure paths

| Test | How | Expected |
| --- | --- | --- |
| Bad input | POST `{"feedUrl":"http://example.com/feed.xml"}`, or a body of `null` | `400` straight away, no job created |
| Feed returns 404 | POST any https feed URL that returns 404 | FAILED. The tool error goes back to the agent, the agent replies without starting a job, and its reply is in `errorInfo`. |
| Episode too large | `sam deploy --parameter-overrides MaxAudioMegabytes=1`, then submit a normal feed | FAILED during the download |
| Throttling | The loop below | Some requests return `429` |

```bash
seq 20 | xargs -P 20 -I{} curl -s -o /dev/null -w '%{http_code}\n' \
  -X POST "$API/jobs" -H 'content-type: application/json' -d '{}' | sort | uniq -c
```

The requests go out in parallel, because one curl at a time is too slow to exceed 1 request per second. The empty body gets a `400` from the Submit Lambda, so the throttling test starts no jobs. After the size test, run `sam deploy --parameter-overrides MaxAudioMegabytes=500` to restore the limit.

The download tool also refuses audio URLs that are http or that redirect to http. Testing that live needs a feed whose audio URL redirects to http, so the unit test `fetchHttps refuses a redirect to http before requesting it` covers it instead.

### Run just the agent step locally

This runs the agent on your machine with your own AWS credentials, against the deployed bucket. It prints what the agent said and the Transcribe job name.

```bash
AWS_REGION=<region> AUDIO_BUCKET=<AudioBucketName output> FEED_URL=https://... \
MODEL_ID=global.anthropic.claude-sonnet-4-6 npm run local
```

`AWS_REGION` is needed unless your AWS profile sets a Region. Without `MODEL_ID` the SDK uses its default, which is also `global.anthropic.claude-sonnet-4-6`.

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
sam delete --stack-name strands-podcast-agent
```

## Security

See [CONTRIBUTING](CONTRIBUTING.md#security-issue-notifications) for more information.

## License

This library is licensed under the MIT-0 License. See the [LICENSE](LICENSE) file.
