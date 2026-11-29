import * as cdk from 'aws-cdk-lib';
import { loadStackPropsFromEnv } from '../lib/config/env-config';
import { LowBudgetStack } from '../lib/low-budget-stack';

const app = new cdk.App();
const stackProps = loadStackPropsFromEnv(process.env);

new LowBudgetStack(app, 'LowBudgetStack', stackProps);
