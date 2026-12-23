import { CreateQueueCommand, SQSClient } from '@aws-sdk/client-sqs';
import { CreateTableCommand, DescribeTimeToLiveCommand, DynamoDBClient, UpdateTimeToLiveCommand,
  waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { aws, table, queue } from './config';

export async function setup() {
  const db = new DynamoDBClient(aws);
  const sqs = new SQSClient(aws);
  const QueueName = new URL(queue).pathname.split('/').pop();
  await sqs.send(new CreateQueueCommand({QueueName}));
  try {
    await db.send(new CreateTableCommand({
      TableName: table, BillingMode:'PAY_PER_REQUEST',
      AttributeDefinitions:[{AttributeName:'roomId',AttributeType:'S'}],
      KeySchema:[{AttributeName:'roomId',KeyType:'HASH'}]
    }));
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ResourceInUseException')) throw error;
  }
  await waitUntilTableExists({client:db,maxWaitTime:90}, {TableName:table});
  const ttl = await db.send(new DescribeTimeToLiveCommand({TableName:table}));
  if (ttl.TimeToLiveDescription?.TimeToLiveStatus === 'DISABLED') {
    await db.send(new UpdateTimeToLiveCommand({TableName:table,
      TimeToLiveSpecification:{AttributeName:'expiresAt',Enabled:true}}));
  }
  console.log('Recursos disponibles',table,queue);
}
if (require.main === module) void setup();
